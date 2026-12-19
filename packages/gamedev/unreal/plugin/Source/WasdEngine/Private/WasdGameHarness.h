#pragma once

#include "CoreMinimal.h"
#include "WasdFrameStream.h"
#include "WasdGameView.h"
#include "WasdHarness.h"
#include "WasdInput.h"
#include "WasdPicture.h"

/** The game's side: its picture, its input, pausing, waiting, and its state. */
class FWasdGameHarness final : public FWasdHarness
{
public:
	explicit FWasdGameHarness(const TSharedRef<SWindow>& Window);
	virtual ~FWasdGameHarness() override;

	/** Whether the picture of the window can be read; without it this must not start. */
	bool HasView() const { return View.IsValid(); }

protected:
	virtual bool GetReady() override;
	virtual void Describe(FJsonObject& Hello) const override;
	virtual void Tick(double Now) override;
	virtual bool Handle(const FString& Type, int64 Id, const TSharedRef<FJsonObject>& Message) override;
	virtual UWorld* FindWorld() const override;

private:
	/** An input request: its events run in order, and a wait among them holds up those after it. */
	struct FSequence
	{
		int64 Id = 0;
		TArray<TSharedPtr<FJsonValue>> Events;
		int32 Index = 0;
		int32 Frames = 0;
		double Started = 0;
		double WaitUntil = 0;
		double Deadline = 0;
	};

	/** A key or button that a sequence holds down, and when to let go of it; 0 leaves that to a later event. */
	struct FHeld
	{
		int64 Sequence = 0;
		FKey Key;
		double ReleaseAt = 0;
	};

	/** A request that answers once the game advanced; a step pauses the game then. */
	struct FWait
	{
		int64 Id = 0;
		bool bStep = false;
		int32 Frames = 0;
		double Seconds = 0;
		double Deadline = 0;
		int32 RanFrames = 0;
		double RanSeconds = 0;
	};

	/** A request for a picture of a frame that begins after it. */
	struct FShot
	{
		int64 Id = 0;
		uint64 After = 0;
		double Deadline = 0;
		FWasdEncoding Encoding;
	};

	void AdvanceSequences(double Now);
	void EndSequence(const FSequence& Sequence, double Now, bool bTimedOut, bool bCancelled);
	void LetGo(int64 Sequence, bool bAll);
	void AdvanceWaits(double Now);
	void EndWait(const FWait& Wait, bool bTimedOut, bool bCancelled);
	void TakeShots(double Now);
	void SendStatus(double Now);
	void Cancel(int64 Request, double Now);
	bool SetPaused(bool bPaused, FString& Error);
	bool IsPaused() const;
	TSharedRef<FJsonObject> PauseState() const;

	FWasdFrameStream Stream{Connection};
	/** After the stream, which it tells of each frame until it is destroyed. */
	TUniquePtr<FWasdGameView> View;
	int32 StartFrames = 0;
	int32 CompleteFrames = 0;
	FWasdInput Input;
	TArray<FSequence> Sequences;
	TArray<FHeld> Held;
	TArray<FWait> Waits;
	TArray<FShot> Shots;
	/** How many screenshots are being prepared. */
	TSharedRef<std::atomic<int32>> Encoding = MakeShared<std::atomic<int32>>(0);
	float OwnMaxFps = 0;
	FString LastStatus;
	double LastStatusAt = 0;
	uint64 LastStatusFrame = 0;
	double Fps = 0;
	bool bFocused = false;
};
