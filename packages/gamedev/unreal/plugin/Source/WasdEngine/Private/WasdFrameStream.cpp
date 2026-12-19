#include "WasdFrameStream.h"

#include "Async/Async.h"
#include "HAL/PlatformProcess.h"
#include "HAL/PlatformTime.h"
#include "Misc/ScopeLock.h"
#include "WasdConnection.h"
#include "WasdGameView.h"

namespace
{
	/** A window that cannot keep up gets fewer frames: none while this many bytes wait. */
	constexpr int64 MaxWaitingBytes = 4 * 1024 * 1024;
	/** After a PNG that took too long, the next test comes after this many seconds, and each later one after twice as many. */
	constexpr double FirstTestDelay = 1.0;
	constexpr double MaxTestDelay = 8.0;
}

void FWasdFrameStream::Start(FWasdGameView& InView, const double FramesPerSecond, const FWasdEncoding& InEncoding, const bool bInLossless)
{
	{
		FScopeLock Scope(&Lock);
		View = &InView;
		Encoding = InEncoding;
		Encoding.bPng = false;
		Encoding.bFast = true;
		bLossless = bInLossless;
		Interval = FramesPerSecond > 0 ? 1 / FramesPerSecond : 0;
		NextAt = 0;
		LastFrame = 0;
		TestAt = 0;
		TestDelay = FirstTestDelay;
		++Requests;
	}
	Advance();
}

void FWasdFrameStream::Advance()
{
	FScopeLock Scope(&Lock);
	const double Now = FPlatformTime::Seconds();
	if (Interval <= 0 || bPreparing || Now < NextAt || Connection.Waiting() > MaxWaitingBytes || View->LatestFrame() == LastFrame)
	{
		return;
	}
	// Keep the rhythm while the game keeps up with it, and start it anew after a pause.
	NextAt = (Now - NextAt < Interval ? NextAt : Now) + Interval;
	const bool bTest = bLossless && !Encoding.bPng && !bTesting && Now >= TestAt;
	bTesting |= bTest;
	bPreparing = true;
	++*Running;
	Async(EAsyncExecution::ThreadPool, [this, Settings = Encoding, Number = ++LastNumber, Request = Requests, bTest, Counter = Running]
	{
		Prepare(Settings, Number, Request, bTest);
		--*Counter;
	});
}

void FWasdFrameStream::Prepare(const FWasdEncoding& Settings, const uint32 Number, const int32 Request, const bool bTest)
{
	FWasdPicture Picture;
	FWasdImage Image;
	double Started = FPlatformTime::Seconds();
	if (View->Read(Picture) && EncodeWasdPicture(Picture, Settings, Image))
	{
		const uint8 Header[] = {
			static_cast<uint8>(Number), static_cast<uint8>(Number >> 8), static_cast<uint8>(Number >> 16), static_cast<uint8>(Number >> 24),
			static_cast<uint8>(Image.Width), static_cast<uint8>(Image.Width >> 8), static_cast<uint8>(Image.Height), static_cast<uint8>(Image.Height >> 8),
		};
		Connection.Send(FWasdConnection::EKind::Frame, Header, Image.Bytes);
	}
	{
		FScopeLock Scope(&Lock);
		bPreparing = false;
		if (Request == Requests)
		{
			LastFrame = Picture.Frame;
			if (Settings.bPng && FPlatformTime::Seconds() - Started > Interval)
			{
				Encoding.bPng = false;
				DelayTest();
			}
		}
	}
	// A newer frame may have come meanwhile.
	Advance();
	if (!bTest)
	{
		return;
	}
	FWasdEncoding Png = Settings;
	Png.bPng = true;
	Started = FPlatformTime::Seconds();
	const bool bEncoded = EncodeWasdPicture(Picture, Png, Image);
	FScopeLock Scope(&Lock);
	bTesting = false;
	if (Request != Requests)
	{
		return;
	}
	if (bEncoded && FPlatformTime::Seconds() - Started <= Interval)
	{
		Encoding.bPng = true;
	}
	else
	{
		DelayTest();
	}
}

void FWasdFrameStream::DelayTest()
{
	TestAt = FPlatformTime::Seconds() + TestDelay;
	TestDelay = FMath::Min(TestDelay * 2, MaxTestDelay);
}

void FWasdFrameStream::Close()
{
	{
		FScopeLock Scope(&Lock);
		Interval = 0;
		++Requests;
	}
	while (*Running > 0)
	{
		FPlatformProcess::Sleep(0.001f);
	}
}
