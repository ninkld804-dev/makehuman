#include "WasdGameView.h"

#if PLATFORM_MAC

#include "Framework/Application/SlateApplication.h"
#include "IMetalDynamicRHI.h"
#include "Misc/Optional.h"
#include "RHICommandList.h"
#include "RHIResources.h"
#include "Rendering/SlateRenderer.h"
#include "RenderingThread.h"
#include "Slate/SlateViewportProvider.h"
#include "Widgets/SWindow.h"

#import <Metal/Metal.h>
#import <QuartzCore/QuartzCore.h>
#include <atomic>

// QuartzCore's way to show one process's layer in another's window, as Chromium and WASD Engine's Godot runtime use it.
extern "C" uint32_t CGSMainConnectionID(void);
@interface CAContext : NSObject
+ (CAContext*)contextWithCGSConnection:(uint32_t)connection options:(NSDictionary*)options;
@property(readonly) uint32_t contextId;
@property(strong) CALayer* layer;
@end

DEFINE_LOG_CATEGORY_STATIC(LogWasdGameView, Log, All);

namespace
{
	TOptional<EWasdPixels> PixelsOf(const MTLPixelFormat Format)
	{
		switch (Format)
		{
		case MTLPixelFormatBGRA8Unorm: case MTLPixelFormatBGRA8Unorm_sRGB: return EWasdPixels::Bgra8;
		case MTLPixelFormatRGBA8Unorm: case MTLPixelFormatRGBA8Unorm_sRGB: return EWasdPixels::Rgba8;
		case MTLPixelFormatBGR10A2Unorm: return EWasdPixels::Bgr10A2;
		case MTLPixelFormatRGB10A2Unorm: return EWasdPixels::Rgb10A2;
		default: return {};
		}
	}

	/** Copies each frame into the layer and into memory with one command buffer of Metal's. */
	class FLayerGameView final : public FWasdGameView
	{
	public:
		FLayerGameView(const SWindow& InWindow, TFunction<void()> InOnFrame) : FWasdGameView(MoveTemp(InOnFrame)), Window(&InWindow)
		{
			id<MTLDevice> Device = (__bridge id<MTLDevice>)GetIMetalDynamicRHI()->RHIGetDevice();
			dispatch_sync(dispatch_get_main_queue(), ^{
				Layer = [[CAMetalLayer alloc] init];
				Layer.device = Device;
				Layer.framebufferOnly = NO; // frames are copied into the drawables
				Layer.opaque = YES;
				// The app puts the context's origin at the top left of the Game tab, so the layer hangs down from it, as LibGodot's does.
				Layer.anchorPoint = CGPointMake(0, 1);
				Layer.position = CGPointZero;
				Context = [[CAContext contextWithCGSConnection:CGSMainConnectionID() options:@{ @"kCAContextCIFilterBehavior" : @"ignore" }] retain];
				Context.layer = Layer;
				[CATransaction flush];
			});
			Handle = FSlateApplication::Get().GetRenderer()->OnBackBufferReadyToPresent().AddRaw(this, &FLayerGameView::CopyFrame);
		}

		virtual ~FLayerGameView() override
		{
			if (FSlateApplication::IsInitialized() && FSlateApplication::Get().GetRenderer() != nullptr)
			{
				FSlateApplication::Get().GetRenderer()->OnBackBufferReadyToPresent().Remove(Handle);
			}
			// Frames on their way still use this view.
			FlushRenderingCommands();
			while (FramesOnGpu > 0)
			{
				FPlatformProcess::Sleep(0.001f);
			}
			for (id<MTLBuffer> Buffer : Buffers)
			{
				[Buffer release];
			}
			Context.layer = nil;
			[Context release];
			[Layer release];
		}

		virtual uint32 LayerContext() const override { return Context.contextId; }
		virtual void SetPresenting(const bool bPresent) override { bPresenting = bPresent; }

	private:
		/** Called on the rendering thread once Slate drew a window, before the window would show it. */
		void CopyFrame(SWindow& Drawn, ISlateViewportProvider& Provider)
		{
			FTextureRHIRef Texture = Provider.GetBackBufferResource();
			if (&Drawn != Window || !Texture.IsValid())
			{
				return;
			}
			++FramesOnGpu;
			FRHICommandListImmediate::Get().EnqueueLambda([this, Texture, Frame = GFrameCounterRenderThread](FRHICommandListImmediate&)
			{
				id<MTLTexture> Source = (__bridge id<MTLTexture>)Texture->GetNativeResource();
				if (Source == nil || !PixelsOf(Source.pixelFormat).IsSet())
				{
					--FramesOnGpu;
					return;
				}
				[Source retain];
				GetIMetalDynamicRHI()->RHIRunOnQueue([this, Source, Frame](MTL::CommandQueue* Queue)
				{
					@autoreleasepool
					{
						Copy((__bridge id<MTLCommandQueue>)Queue, Source, Frame);
					}
					[Source release];
				}, false);
			});
		}

		void Copy(id<MTLCommandQueue> Queue, id<MTLTexture> Source, const uint64 Frame)
		{
			const CGSize Size = CGSizeMake(Source.width, Source.height);
			if (!CGSizeEqualToSize(Layer.drawableSize, Size) || Layer.pixelFormat != Source.pixelFormat)
			{
				[CATransaction begin];
				[CATransaction setDisableActions:YES];
				Layer.pixelFormat = Source.pixelFormat;
				Layer.drawableSize = Size;
				Layer.bounds = CGRectMake(0, 0, Size.width, Size.height);
				[CATransaction commit];
				[CATransaction flush];
			}
			id<CAMetalDrawable> Drawable = bPresenting ? [Layer nextDrawable] : nil;
			const NSUInteger RowBytes = Source.width * 4;
			const int32 Index = ClaimBuffer(Queue.device, RowBytes * Source.height);
			if (Drawable == nil && Index == INDEX_NONE)
			{
				--FramesOnGpu;
				return;
			}
			id<MTLCommandBuffer> Commands = [Queue commandBuffer];
			id<MTLBlitCommandEncoder> Blit = [Commands blitCommandEncoder];
			if (Drawable != nil)
			{
				[Blit copyFromTexture:Source toTexture:Drawable.texture];
			}
			FCopy InMemory;
			if (Index != INDEX_NONE)
			{
				[Blit copyFromTexture:Source sourceSlice:0 sourceLevel:0 sourceOrigin:MTLOriginMake(0, 0, 0) sourceSize:MTLSizeMake(Source.width, Source.height, 1)
					toBuffer:Buffers[Index] destinationOffset:0 destinationBytesPerRow:RowBytes destinationBytesPerImage:RowBytes * Source.height];
				InMemory.Pixels = static_cast<const uint32*>(Buffers[Index].contents);
				InMemory.Pitch = InMemory.Width = static_cast<int32>(Source.width);
				InMemory.Height = static_cast<int32>(Source.height);
				InMemory.Format = PixelsOf(Source.pixelFormat).GetValue();
				InMemory.Frame = Frame;
			}
			[Blit endEncoding];
			[Commands addCompletedHandler:^(id<MTLCommandBuffer>) {
				if (Index != INDEX_NONE)
				{
					FinishCopy(Index, InMemory);
				}
				--FramesOnGpu;
			}];
			if (Drawable != nil)
			{
				[Commands presentDrawable:Drawable];
			}
			[Commands commit];
		}

		/** @return the index of a claimed copy whose buffer has the size, or INDEX_NONE. */
		int32 ClaimBuffer(id<MTLDevice> Device, const NSUInteger Bytes)
		{
			const int32 Index = ClaimCopy();
			if (Index == INDEX_NONE)
			{
				return INDEX_NONE;
			}
			if (Buffers[Index] == nil || Buffers[Index].length != Bytes)
			{
				[Buffers[Index] release];
				Buffers[Index] = [Device newBufferWithLength:Bytes options:MTLResourceStorageModeShared];
			}
			if (Buffers[Index] == nil)
			{
				DropCopy(Index);
				return INDEX_NONE;
			}
			return Index;
		}

		const SWindow* Window;
		FDelegateHandle Handle;
		CAMetalLayer* Layer = nil;
		CAContext* Context = nil;
		id<MTLBuffer> Buffers[MaxCopies] = {};
		std::atomic<int32> FramesOnGpu{0};
		std::atomic<bool> bPresenting{true};
	};
}

TUniquePtr<FWasdGameView> CreateWasdLayerView(const SWindow& Window, TFunction<void()> InOnFrame)
{
	if (!IsRHIMetal())
	{
		UE_LOG(LogWasdGameView, Error, TEXT("The game does not render with Metal, so WASD Engine cannot show it."));
		return nullptr;
	}
	return MakeUnique<FLayerGameView>(Window, MoveTemp(InOnFrame));
}

#endif
