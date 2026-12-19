#include "WasdGameView.h"

#include "Async/Async.h"
#include "Framework/Application/SlateApplication.h"
#include "HAL/Event.h"
#include "HAL/PlatformProcess.h"
#include "Misc/CommandLine.h"
#include "Misc/Optional.h"
#include "Misc/Parse.h"
#include "Misc/ScopeLock.h"
#include "PixelFormat.h"
#include "RHICommandList.h"
#include "RHIGPUReadback.h"
#include "RHIResources.h"
#include "RenderGraphBuilder.h"
#include "RenderGraphUtils.h"
#include "Rendering/SlateRenderer.h"
#include "RenderingThread.h"
#include "Slate/SlateViewportProvider.h"
#include "Widgets/SWindow.h"

namespace
{
	/** Turn one row of a frame into opaque pixels of 4 bytes, blue first. */
	void ConvertRow(const uint32* Source, uint8* Target, const int32 Width, const EWasdPixels Format)
	{
		const bool bTenBits = Format == EWasdPixels::Bgr10A2 || Format == EWasdPixels::Rgb10A2;
		const bool bBlueFirst = Format == EWasdPixels::Bgr10A2 || Format == EWasdPixels::Bgra8;
		for (int32 Column = 0; Column < Width; ++Column, Target += 4)
		{
			const uint32 Pixel = Source[Column];
			const uint8 First = static_cast<uint8>(bTenBits ? Pixel >> 2 : Pixel);
			const uint8 Second = static_cast<uint8>(bTenBits ? Pixel >> 12 : Pixel >> 8);
			const uint8 Third = static_cast<uint8>(bTenBits ? Pixel >> 22 : Pixel >> 16);
			Target[0] = bBlueFirst ? First : Third;
			Target[1] = Second;
			Target[2] = bBlueFirst ? Third : First;
			Target[3] = 255;
		}
	}

	TOptional<EWasdPixels> PixelsOf(const EPixelFormat Format)
	{
		switch (Format)
		{
		case PF_B8G8R8A8: return EWasdPixels::Bgra8;
		case PF_R8G8B8A8: return EWasdPixels::Rgba8;
		case PF_A2B10G10R10: return EWasdPixels::Rgb10A2;
		default: return {};
		}
	}

	/**
	 * Copies the frames through Unreal's own graphics interface, which works on every platform. The graphics card makes
	 * each copy while the game goes on, and a thread of this view looks for finished ones.
	 */
	class FCopiedGameView final : public FWasdGameView
	{
	public:
		FCopiedGameView(const SWindow& InWindow, TFunction<void()> InOnFrame)
			: FWasdGameView(MoveTemp(InOnFrame)), Window(&InWindow), CopyStarted(FPlatformProcess::GetSynchEventFromPool(false))
		{
			Handle = FSlateApplication::Get().GetRenderer()->OnBackBufferReadyToPresent().AddRaw(this, &FCopiedGameView::CopyFrame);
			Watcher = Async(EAsyncExecution::Thread, [this] { Watch(); });
		}

		virtual ~FCopiedGameView() override
		{
			if (FSlateApplication::IsInitialized() && FSlateApplication::Get().GetRenderer() != nullptr)
			{
				FSlateApplication::Get().GetRenderer()->OnBackBufferReadyToPresent().Remove(Handle);
			}
			bClosing = true;
			CopyStarted->Trigger();
			Watcher.Wait();
			ENQUEUE_RENDER_COMMAND(WasdReleaseFrames)([this](FRHICommandListImmediate&)
			{
				for (FTransfer& Transfer : Transfers)
				{
					Release(Transfer);
					Transfer.bPending = false;
					Transfer.Readback.Reset();
				}
			});
			// What the rendering thread still does for this view ends before the view does.
			FlushRenderingCommands();
			FPlatformProcess::ReturnSynchEventToPool(CopyStarted);
		}

	private:
		/** The way of a frame from the graphics card into memory; only the rendering thread uses it. */
		struct FTransfer
		{
			TUniquePtr<FRHIGPUTextureReadback> Readback;
			EPixelFormat Format = PF_Unknown;
			FIntPoint Size = FIntPoint::ZeroValue;
			uint64 Frame = 0;
			bool bPending = false;
			bool bMapped = false;
		};

		/** Called on the rendering thread once Slate drew a window, before the window would show it. */
		void CopyFrame(SWindow& Drawn, ISlateViewportProvider& Provider)
		{
			FRHITexture* Texture = &Drawn == Window ? Provider.GetBackBufferResource() : nullptr;
			if (Texture == nullptr || !PixelsOf(Texture->GetFormat()).IsSet())
			{
				return;
			}
			FinishTransfers();
			const int32 Index = ClaimCopy();
			if (Index == INDEX_NONE)
			{
				return;
			}
			FTransfer& Transfer = Transfers[Index];
			Release(Transfer);
			// A readback keeps the size and format of its first frame.
			if (!Transfer.Readback.IsValid() || Transfer.Size != Texture->GetSizeXY() || Transfer.Format != Texture->GetFormat())
			{
				Transfer.Readback = MakeUnique<FRHIGPUTextureReadback>(TEXT("WasdFrame"));
				Transfer.Size = Texture->GetSizeXY();
				Transfer.Format = Texture->GetFormat();
			}
			Transfer.Frame = GFrameCounterRenderThread;
			FRDGBuilder GraphBuilder(FRHICommandListImmediate::Get(), RDG_EVENT_NAME("WasdFrame"));
			const FRDGTextureRef Source = RegisterExternalTexture(GraphBuilder, Texture, TEXT("WasdWindow"));
			AddEnqueueCopyPass(GraphBuilder, Transfer.Readback.Get(), Source);
			GraphBuilder.SetTextureAccessFinal(Source, ERHIAccess::Present);
			GraphBuilder.Execute();
			Transfer.bPending = true;
			++Pending;
			CopyStarted->Trigger();
		}

		/** Hand out the frames that arrived in memory. */
		void FinishTransfers()
		{
			for (int32 Index = 0; Index < MaxCopies; ++Index)
			{
				FTransfer& Transfer = Transfers[Index];
				if (!Transfer.bPending || !Transfer.Readback->IsReady())
				{
					continue;
				}
				FCopy Copy;
				Copy.Pixels = static_cast<const uint32*>(Transfer.Readback->Lock(Copy.Pitch));
				Copy.Width = Transfer.Size.X;
				Copy.Height = Transfer.Size.Y;
				Copy.Format = PixelsOf(Transfer.Format).GetValue();
				Copy.Frame = Transfer.Frame;
				Transfer.bPending = false;
				Transfer.bMapped = Copy.Pixels != nullptr;
				--Pending;
				if (Transfer.bMapped)
				{
					FinishCopy(Index, Copy);
				}
				else
				{
					DropCopy(Index);
				}
			}
		}

		static void Release(FTransfer& Transfer)
		{
			if (Transfer.bMapped)
			{
				Transfer.bMapped = false;
				Transfer.Readback->Unlock();
			}
		}

		/** Look every millisecond whether a frame arrived, which only the rendering thread may ask, until none is on its way. */
		void Watch()
		{
			while (!bClosing)
			{
				if (Pending == 0)
				{
					CopyStarted->Wait();
					continue;
				}
				if (!bLooking.exchange(true))
				{
					ENQUEUE_RENDER_COMMAND(WasdFinishFrames)([this](FRHICommandListImmediate&)
					{
						FinishTransfers();
						bLooking = false;
					});
				}
				FPlatformProcess::Sleep(0.001f);
			}
		}

		const SWindow* Window;
		FDelegateHandle Handle;
		FTransfer Transfers[MaxCopies];
		FEvent* CopyStarted;
		TFuture<void> Watcher;
		std::atomic<int32> Pending{0};
		std::atomic<bool> bLooking{false};
		std::atomic<bool> bClosing{false};
	};
}

TUniquePtr<FWasdGameView> FWasdGameView::Create(const TSharedRef<SWindow>& Window, TFunction<void()> InOnFrame)
{
	if (FSlateApplication::Get().GetRenderer() == nullptr)
	{
		return nullptr;
	}
#if PLATFORM_MAC
	// The option lets a Mac take the way of every other platform, which is how tests reach it.
	if (!FParse::Param(FCommandLine::Get(), TEXT("WasdNoLayer")))
	{
		return CreateWasdLayerView(*Window, MoveTemp(InOnFrame));
	}
#endif
	return MakeUnique<FCopiedGameView>(*Window, MoveTemp(InOnFrame));
}

bool FWasdGameView::Read(FWasdPicture& Picture)
{
	FSlot* Slot;
	{
		FScopeLock Scope(&Lock);
		if (Latest == INDEX_NONE)
		{
			return false;
		}
		Slot = &Slots[Latest];
		++Slot->Readers;
	}
	const FCopy& Copy = Slot->Copy;
	Picture.Width = Copy.Width;
	Picture.Height = Copy.Height;
	Picture.Frame = Copy.Frame;
	Picture.Pixels.SetNumUninitialized(static_cast<int64>(Copy.Width) * Copy.Height * 4);
	for (int32 Row = 0; Row < Copy.Height; ++Row)
	{
		ConvertRow(Copy.Pixels + static_cast<int64>(Row) * Copy.Pitch, Picture.Pixels.GetData() + static_cast<int64>(Row) * Copy.Width * 4, Copy.Width, Copy.Format);
	}
	FScopeLock Scope(&Lock);
	--Slot->Readers;
	return true;
}

int32 FWasdGameView::ClaimCopy()
{
	FScopeLock Scope(&Lock);
	for (int32 Index = 0; Index < MaxCopies; ++Index)
	{
		if (Index != Latest && !Slots[Index].bClaimed && Slots[Index].Readers == 0)
		{
			Slots[Index].bClaimed = true;
			return Index;
		}
	}
	return INDEX_NONE;
}

void FWasdGameView::DropCopy(const int32 Index)
{
	FScopeLock Scope(&Lock);
	Slots[Index].bClaimed = false;
}

void FWasdGameView::FinishCopy(const int32 Index, const FCopy& Copy)
{
	{
		FScopeLock Scope(&Lock);
		Slots[Index].bClaimed = false;
		if (Copy.Frame < Newest)
		{
			return;
		}
		Slots[Index].Copy = Copy;
		Latest = Index;
		Newest = Copy.Frame;
	}
	OnFrame();
}
