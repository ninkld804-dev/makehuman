#pragma once

#include "CoreMinimal.h"
#include "HAL/CriticalSection.h"
#include "Templates/SharedPointer.h"
#include "WasdPicture.h"
#include <atomic>

class FWasdConnection;
class FWasdGameView;

/**
 * The frames that WASD Engine draws where it shows no layer of the game: each goes out once it is in memory, as often as
 * the app asked. One frame is prepared at a time, and those that come meanwhile are left out. An app that asks for lossless
 * frames gets PNG while a PNG takes no longer to prepare than the time between two frames, and JPEG otherwise.
 */
class FWasdFrameStream
{
public:
	/** @param InConnection takes the frames; it must outlive this. */
	explicit FWasdFrameStream(FWasdConnection& InConnection) : Connection(InConnection) {}

	/**
	 * Start the stream or change it.
	 * @param InView the frames; they must exist until Close returns.
	 * @param FramesPerSecond most frames per second; 0 stops the stream.
	 * @param InEncoding the largest width and the JPEG quality.
	 * @param bInLossless whether frames are PNG while that keeps up.
	 */
	void Start(FWasdGameView& InView, double FramesPerSecond, const FWasdEncoding& InEncoding, bool bInLossless);

	/** Prepare the newest frame when it is new and due; called after each new frame, on any thread. */
	void Advance();

	/** Send nothing more, and wait for the frames that are being prepared. */
	void Close();

private:
	void Prepare(const FWasdEncoding& Settings, uint32 Number, int32 Request, bool bTest);
	void DelayTest();

	FWasdConnection& Connection;
	TSharedRef<std::atomic<int32>> Running = MakeShared<std::atomic<int32>>(0);

	/** Guards everything below. */
	FCriticalSection Lock;
	FWasdGameView* View = nullptr;
	FWasdEncoding Encoding;
	bool bLossless = false;
	/** Seconds between two frames; 0 without a stream. */
	double Interval = 0;
	double NextAt = 0;
	/** The last frame that went out, as GFrameCounter counts. */
	uint64 LastFrame = 0;
	uint32 LastNumber = 0;
	/** Counts the requests, so that a frame prepared for an earlier one changes nothing. */
	int32 Requests = 0;
	bool bPreparing = false;
	/** A PNG of a frame that goes out as JPEG finds out whether PNG would keep up. */
	bool bTesting = false;
	double TestAt = 0;
	double TestDelay = 0;
};
