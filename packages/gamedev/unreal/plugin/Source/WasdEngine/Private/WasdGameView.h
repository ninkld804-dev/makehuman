#pragma once

#include "Containers/Array.h"
#include "CoreMinimal.h"
#include "HAL/CriticalSection.h"
#include "Templates/Function.h"
#include "Templates/UniquePtr.h"
#include <atomic>

class SWindow;

/** A picture of the game window: opaque sRGB pixels of 4 bytes, blue first, row by row from the top. */
struct FWasdPicture
{
	int32 Width = 0;
	int32 Height = 0;
	/** The number of the frame, as GFrameCounter counts. */
	uint64 Frame = 0;
	TArray64<uint8> Pixels;
};

/** The order of the colors in a frame's pixels of 4 bytes, from the lowest bits up. */
enum class EWasdPixels : uint8
{
	Bgra8,
	Rgba8,
	Bgr10A2,
	Rgb10A2,
};

/**
 * The finished frames of the game window, with its interface, in memory that screenshots and streamed frames read. On a Mac
 * each also goes into a layer that WASD Engine's window shows beside its own content. It works without a window on the screen.
 */
class FWasdGameView
{
public:
	virtual ~FWasdGameView() = default;

	/**
	 * @param Window the game window.
	 * @param InOnFrame called on any thread after each new frame in memory.
	 * @return the view of the window, or null when nothing draws it.
	 */
	static TUniquePtr<FWasdGameView> Create(const TSharedRef<SWindow>& Window, TFunction<void()> InOnFrame);

	/** The id of the Core Animation context that holds the layer; 0 without a layer, and WASD Engine then draws streamed frames. */
	virtual uint32 LayerContext() const { return 0; }

	/** Whether frames go into the layer; without it they only go into memory, and the game never waits for the screen. */
	virtual void SetPresenting(bool) {}

	/** The number of the newest frame in memory, 0 before the first. */
	uint64 LatestFrame() const { return Newest; }

	/** Copy the newest frame; any thread may call this. @return whether there is one. */
	bool Read(FWasdPicture& Picture);

protected:
	/** A frame in memory that the processor reads. */
	struct FCopy
	{
		const uint32* Pixels = nullptr;
		/** Pixels from the start of one row to the start of the next. */
		int32 Pitch = 0;
		int32 Width = 0;
		int32 Height = 0;
		EWasdPixels Format = EWasdPixels::Bgra8;
		uint64 Frame = 0;
	};

	/** One for the newest frame, one that is still read, and the rest for frames that the graphics card has yet to finish. */
	static constexpr int32 MaxCopies = 5;

	explicit FWasdGameView(TFunction<void()> InOnFrame) : OnFrame(MoveTemp(InOnFrame)) {}

	/** @return the index of a copy to write next, which nobody reads and which does not hold the newest frame, or INDEX_NONE. */
	int32 ClaimCopy();

	/** Nothing goes into a claimed copy after all. */
	void DropCopy(int32 Index);

	/** Hand out a claimed copy, whose memory stays as it is until ClaimCopy returns it again. */
	void FinishCopy(int32 Index, const FCopy& Copy);

private:
	struct FSlot
	{
		FCopy Copy;
		int32 Readers = 0;
		bool bClaimed = false;
	};

	TFunction<void()> OnFrame;
	FCriticalSection Lock;
	FSlot Slots[MaxCopies];
	int32 Latest = INDEX_NONE;
	std::atomic<uint64> Newest{0};
};

#if PLATFORM_MAC
/** @return the view that also puts each frame into a layer, or null when the game does not render with Metal. */
TUniquePtr<FWasdGameView> CreateWasdLayerView(const SWindow& Window, TFunction<void()> InOnFrame);
#endif
