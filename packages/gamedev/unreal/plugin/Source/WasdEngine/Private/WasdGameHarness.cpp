#include "WasdGameHarness.h"

#include "AssetCompilingManager.h"
#include "Async/Async.h"
#include "Engine/Engine.h"
#include "Engine/GameViewportClient.h"
#include "Engine/World.h"
#include "Framework/Application/SlateApplication.h"
#include "GameFramework/GameStateBase.h"
#include "GameFramework/PlayerController.h"
#include "GameFramework/PlayerState.h"
#include "GameFramework/WorldSettings.h"
#include "HAL/PlatformTime.h"
#include "Misc/App.h"
#include "Misc/CommandLine.h"
#include "Misc/Parse.h"
#include "RHI.h"
#include "RHIShaderPlatform.h"

namespace
{
	/**
	 * The game counts as started once so many frames in a row had everything they draw. Unreal's temporal upscaler keeps
	 * stray bright pixels of the very first frame for about that long.
	 */
	constexpr int32 MinCompleteFrames = 20;
	/** It also does after so many frames, such as when each one needs something new. */
	constexpr int32 MaxStartFrames = 60;
	/** How long a screenshot waits for the game to draw a new frame. */
	constexpr double ShotSeconds = 10.0;
	constexpr double StatusSeconds = 1.0;

	/** Godot's numbers of a visible and a captured mouse, which the app's window reads. */
	constexpr int32 MouseVisible = 0;
	constexpr int32 MouseCaptured = 2;

	double Deadline(const FJsonObject& Message, const double Now)
	{
		double Milliseconds = 0;
		return Message.TryGetNumberField(TEXT("timeoutMs"), Milliseconds) && Milliseconds > 0 ? Now + Milliseconds / 1000 : 0;
	}

	FWasdEncoding ReadEncoding(const FJsonObject& Message)
	{
		FWasdEncoding Encoding;
		FString Format;
		Encoding.bPng = Message.TryGetStringField(TEXT("format"), Format) && Format == TEXT("png");
		double Quality = 0.8;
		Message.TryGetNumberField(TEXT("quality"), Quality);
		Encoding.Quality = FMath::Clamp(FMath::RoundToInt32(Quality * 100), 1, 100);
		Message.TryGetNumberField(TEXT("maxWidth"), Encoding.MaxWidth);
		Message.TryGetNumberField(TEXT("minWidth"), Encoding.MinWidth);
		const TSharedPtr<FJsonObject>* Region = nullptr;
		if (Message.TryGetObjectField(TEXT("region"), Region))
		{
			double X = 0, Y = 0, Width = 0, Height = 0;
			(*Region)->TryGetNumberField(TEXT("x"), X);
			(*Region)->TryGetNumberField(TEXT("y"), Y);
			(*Region)->TryGetNumberField(TEXT("width"), Width);
			(*Region)->TryGetNumberField(TEXT("height"), Height);
			Encoding.Region = FIntRect(FMath::FloorToInt32(X), FMath::FloorToInt32(Y), FMath::CeilToInt32(X + Width), FMath::CeilToInt32(Y + Height));
		}
		return Encoding;
	}

	FIntPoint WindowSize()
	{
		const UGameViewportClient* Client = GEngine->GameViewport;
		const FIntPoint Size = Client == nullptr || Client->Viewport == nullptr ? FIntPoint::ZeroValue : Client->Viewport->GetSizeXY();
		return Size.GetMin() > 0 ? Size : FIntPoint(GSystemResolution.ResX, GSystemResolution.ResY);
	}
}

FWasdGameHarness::FWasdGameHarness(const TSharedRef<SWindow>& Window) : View(FWasdGameView::Create(Window, [this] { Stream.Advance(); }))
{
	// Another process shows this game, so Unreal never sees its window in front; without this it would mute the game.
	FApp::SetHasFocusFunction([] { return true; });
	// A pointer of the game's own: it never reads, moves, or hides the computer's.
	FSlateApplication::Get().UsePlatformCursorForCursorUser(false);
	// Without a screen to wait for, a game that sets no limit would draw as many frames as the computer can.
	OwnMaxFps = GEngine->GetMaxFPS();
	if (float Limit = 0; FParse::Value(FCommandLine::Get(), TEXT("-WasdMaxFps="), Limit) && Limit > 0 && (OwnMaxFps <= 0 || OwnMaxFps > Limit))
	{
		OwnMaxFps = Limit;
		GEngine->SetMaxFPS(Limit);
	}
}

FWasdGameHarness::~FWasdGameHarness()
{
	Stream.Close();
	while (Encoding->load() > 0)
	{
		FPlatformProcess::Sleep(0.001f);
	}
}

UWorld* FWasdGameHarness::FindWorld() const
{
	return GEngine->GameViewport == nullptr ? nullptr : GEngine->GameViewport->GetWorld();
}

bool FWasdGameHarness::GetReady()
{
	if (const UWorld* World = FindWorld(); World == nullptr || !World->HasBegunPlay())
	{
		return false;
	}
	// Unreal draws a stand-in for every shader, texture, and mesh that a project's first start has yet to compile, and
	// finds out frame by frame which ones it needs. The game stands still while this waits for them.
	FAssetCompilingManager& Compiling = FAssetCompilingManager::Get();
	const bool bComplete = Compiling.GetNumRemainingAssets() == 0;
	if (!bComplete)
	{
		Compiling.FinishAllCompilation();
	}
	CompleteFrames = bComplete ? CompleteFrames + 1 : 0;
	return CompleteFrames >= MinCompleteFrames || ++StartFrames >= MaxStartFrames;
}

void FWasdGameHarness::Describe(FJsonObject& Hello) const
{
	const FIntPoint Size = WindowSize();
	Hello.SetStringField(TEXT("mainScene"), TEXT(""));
	Hello.SetStringField(TEXT("displayServer"), TEXT("embedded"));
	Hello.SetStringField(TEXT("renderingDriver"), GDynamicRHI->GetName());
	Hello.SetStringField(TEXT("renderingMethod"), LexToString(GMaxRHIFeatureLevel));
	Hello.SetNumberField(TEXT("width"), Size.X);
	Hello.SetNumberField(TEXT("height"), Size.Y);
	if (const uint32 Context = View->LayerContext(); Context != 0)
	{
		const TSharedRef<FJsonObject> Layer = MakeShared<FJsonObject>();
		Layer->SetNumberField(TEXT("context"), Context);
		Layer->SetNumberField(TEXT("scale"), 1);
		Hello.SetObjectField(TEXT("layer"), Layer);
	}
}

bool FWasdGameHarness::Handle(const FString& Type, const int64 Id, const TSharedRef<FJsonObject>& Message)
{
	const double Now = FPlatformTime::Seconds();
	if (Type == TEXT("input"))
	{
		FSequence& Sequence = Sequences.Emplace_GetRef();
		Sequence.Id = Id;
		Sequence.Deadline = Deadline(*Message, Now);
		const TArray<TSharedPtr<FJsonValue>>* Events = nullptr;
		if (Message->TryGetArrayField(TEXT("events"), Events))
		{
			Sequence.Events = *Events;
		}
		return true;
	}
	if (Type == TEXT("wait") || Type == TEXT("step"))
	{
		FWait Wait;
		Wait.Id = Id;
		Wait.bStep = Type == TEXT("step");
		Wait.Deadline = Deadline(*Message, Now);
		Message->TryGetNumberField(TEXT("frames"), Wait.Frames);
		Message->TryGetNumberField(TEXT("seconds"), Wait.Seconds);
		if (FString Error; Wait.bStep && !SetPaused(false, Error))
		{
			Refuse(Id, Error);
			return true;
		}
		Waits.Add(Wait);
		return true;
	}
	if (Type == TEXT("pause") || Type == TEXT("resume"))
	{
		FString Error;
		if (SetPaused(Type == TEXT("pause"), Error))
		{
			Answer(Id, PauseState());
		}
		else
		{
			Refuse(Id, Error);
		}
		return true;
	}
	if (Type == TEXT("screenshot"))
	{
		Shots.Add({ Id, GFrameCounter, Now + ShotSeconds, ReadEncoding(*Message) });
		return true;
	}
	if (Type == TEXT("stream"))
	{
		double FramesPerSecond = 0;
		bool bLossless = false;
		Message->TryGetNumberField(TEXT("fps"), FramesPerSecond);
		Message->TryGetBoolField(TEXT("lossless"), bLossless);
		Stream.Start(*View, FramesPerSecond, ReadEncoding(*Message), bLossless);
		Answer(Id, MakeShared<FJsonObject>());
		return true;
	}
	if (Type == TEXT("pace"))
	{
		double MaxFps = 0;
		bool bPresent = true;
		Message->TryGetNumberField(TEXT("maxFps"), MaxFps);
		Message->TryGetBoolField(TEXT("present"), bPresent);
		GEngine->SetMaxFPS(MaxFps > 0 ? static_cast<float>(MaxFps) : OwnMaxFps);
		View->SetPresenting(bPresent);
		Answer(Id, MakeShared<FJsonObject>());
		return true;
	}
	if (Type == TEXT("cancel"))
	{
		int64 Request = 0;
		Message->TryGetNumberField(TEXT("request"), Request);
		Cancel(Request, Now);
		return true;
	}
	return false;
}

void FWasdGameHarness::Tick(const double Now)
{
	if (const UWorld* World = FindWorld(); !bFocused && World != nullptr && GEngine->GetFirstLocalPlayerController(World) != nullptr)
	{
		bFocused = true;
		Input.Focus();
	}
	AdvanceWaits(Now);
	AdvanceSequences(Now);
	Input.Tick();
	TakeShots(Now);
	SendStatus(Now);
}

void FWasdGameHarness::AdvanceSequences(const double Now)
{
	for (int32 Index = Held.Num() - 1; Index >= 0; --Index)
	{
		if (Held[Index].ReleaseAt > 0 && Now >= Held[Index].ReleaseAt)
		{
			const FKey Key = Held[Index].Key;
			Held.RemoveAt(Index);
			Input.Release(Key);
		}
	}
	for (int32 Index = Sequences.Num() - 1; Index >= 0; --Index)
	{
		if (Sequences[Index].Deadline > 0 && Now >= Sequences[Index].Deadline)
		{
			const FSequence Late = Sequences[Index];
			Sequences.RemoveAt(Index);
			EndSequence(Late, Now, true, false);
		}
	}
	if (Sequences.IsEmpty())
	{
		return;
	}
	FSequence& Sequence = Sequences[0];
	if (Sequence.Frames++ == 0)
	{
		Sequence.Started = Now;
	}
	if (Now < Sequence.WaitUntil)
	{
		return;
	}
	if (Sequence.WaitUntil > 0)
	{
		Sequence.WaitUntil = 0;
		++Sequence.Index;
	}
	for (; Sequence.Index < Sequence.Events.Num(); ++Sequence.Index)
	{
		const TSharedPtr<FJsonObject>* Event = nullptr;
		if (!Sequence.Events[Sequence.Index]->TryGetObject(Event))
		{
			continue;
		}
		if (double Seconds = 0; (*Event)->TryGetNumberField(TEXT("wait"), Seconds))
		{
			if (Seconds > 0)
			{
				Sequence.WaitUntil = Now + Seconds;
				return;
			}
			continue;
		}
		const FWasdDelivery Delivery = Input.Deliver(**Event);
		if (!Delivery.Error.IsEmpty())
		{
			const FString Message = FString::Printf(TEXT("input event %d: %s"), Sequence.Index, *Delivery.Error);
			const int64 Id = Sequence.Id;
			Sequences.RemoveAt(0);
			LetGo(Id, true);
			Refuse(Id, Message);
			return;
		}
		if (Delivery.Pressed.IsValid())
		{
			double Hold = 0;
			const bool bHold = (*Event)->TryGetNumberField(TEXT("hold"), Hold);
			Held.Add({ Sequence.Id, Delivery.Pressed, bHold ? Now + FMath::Max(Hold, 0.001) : 0 });
		}
		else if (Delivery.Released.IsValid())
		{
			Held.RemoveAll([&Delivery](const FHeld& Press) { return Press.Key == Delivery.Released; });
		}
	}
	const FSequence Done = Sequences[0];
	Sequences.RemoveAt(0);
	EndSequence(Done, Now, false, false);
}

void FWasdGameHarness::EndSequence(const FSequence& Sequence, const double Now, const bool bTimedOut, const bool bCancelled)
{
	LetGo(Sequence.Id, bTimedOut || bCancelled);
	const TSharedRef<FJsonObject> Fields = MakeShared<FJsonObject>();
	Fields->SetNumberField(TEXT("events"), Sequence.Index);
	Fields->SetNumberField(TEXT("frames"), Sequence.Frames);
	Fields->SetNumberField(TEXT("seconds"), Sequence.Frames > 0 ? Now - Sequence.Started : 0);
	Fields->SetNumberField(TEXT("frame"), static_cast<double>(GFrameCounter));
	Fields->SetBoolField(TEXT("timedOut"), bTimedOut);
	Fields->SetBoolField(TEXT("cancelled"), bCancelled);
	Answer(Sequence.Id, Fields);
}

/** Forget what a sequence holds down: keys with a `hold` stay until then, and others until a later event, unless `bAll` lets go of all. */
void FWasdGameHarness::LetGo(const int64 Sequence, const bool bAll)
{
	for (int32 Index = Held.Num() - 1; Index >= 0; --Index)
	{
		if (Held[Index].Sequence != Sequence || (!bAll && Held[Index].ReleaseAt > 0))
		{
			continue;
		}
		const FKey Key = Held[Index].Key;
		Held.RemoveAt(Index);
		if (bAll)
		{
			Input.Release(Key);
		}
	}
}

void FWasdGameHarness::AdvanceWaits(const double Now)
{
	const UWorld* World = FindWorld();
	const bool bRunning = World != nullptr && !World->IsPaused();
	for (int32 Index = Waits.Num() - 1; Index >= 0; --Index)
	{
		FWait& Wait = Waits[Index];
		if (bRunning)
		{
			++Wait.RanFrames;
			Wait.RanSeconds += World->GetDeltaSeconds();
		}
		const bool bDone = Wait.Frames > 0 ? Wait.RanFrames >= Wait.Frames : Wait.RanSeconds >= Wait.Seconds;
		if (const bool bTimedOut = !bDone && Wait.Deadline > 0 && Now >= Wait.Deadline; bDone || bTimedOut)
		{
			const FWait Ended = Wait;
			Waits.RemoveAt(Index);
			EndWait(Ended, bTimedOut, false);
		}
	}
}

void FWasdGameHarness::EndWait(const FWait& Wait, const bool bTimedOut, const bool bCancelled)
{
	if (Wait.bStep)
	{
		FString Error;
		SetPaused(true, Error);
	}
	const TSharedRef<FJsonObject> Fields = PauseState();
	Fields->SetNumberField(TEXT("frames"), Wait.RanFrames);
	Fields->SetNumberField(TEXT("seconds"), Wait.RanSeconds);
	Fields->SetBoolField(TEXT("timedOut"), bTimedOut);
	Fields->SetBoolField(TEXT("cancelled"), bCancelled);
	Answer(Wait.Id, Fields);
}

void FWasdGameHarness::Cancel(const int64 Request, const double Now)
{
	if (const int32 Index = Sequences.IndexOfByPredicate([Request](const FSequence& Sequence) { return Sequence.Id == Request; }); Index != INDEX_NONE)
	{
		const FSequence Sequence = Sequences[Index];
		Sequences.RemoveAt(Index);
		EndSequence(Sequence, Now, false, true);
	}
	if (const int32 Index = Waits.IndexOfByPredicate([Request](const FWait& Wait) { return Wait.Id == Request; }); Index != INDEX_NONE)
	{
		const FWait Wait = Waits[Index];
		Waits.RemoveAt(Index);
		EndWait(Wait, false, true);
	}
	Shots.RemoveAll([Request](const FShot& Shot) { return Shot.Id == Request; });
}

void FWasdGameHarness::TakeShots(const double Now)
{
	for (int32 Index = Shots.Num() - 1; Index >= 0; --Index)
	{
		const FShot& Shot = Shots[Index];
		if (View->LatestFrame() <= Shot.After)
		{
			if (Now >= Shot.Deadline)
			{
				Refuse(Shot.Id, TEXT("the game drew no new frame"));
				Shots.RemoveAt(Index);
			}
			continue;
		}
		++*Encoding;
		Async(EAsyncExecution::ThreadPool, [this, Shot, bPaused = IsPaused(), Running = Encoding]
		{
			FWasdPicture Picture;
			FWasdImage Image;
			if (!View->Read(Picture) || !EncodeWasdPicture(Picture, Shot.Encoding, Image))
			{
				Refuse(Shot.Id, TEXT("the picture could not be read; a region must lie within the window"));
			}
			else
			{
				const TSharedRef<FJsonObject> Fields = MakeShared<FJsonObject>();
				Fields->SetStringField(TEXT("format"), Shot.Encoding.bPng ? TEXT("png") : TEXT("jpeg"));
				Fields->SetNumberField(TEXT("width"), Image.Width);
				Fields->SetNumberField(TEXT("height"), Image.Height);
				Fields->SetNumberField(TEXT("windowWidth"), Picture.Width);
				Fields->SetNumberField(TEXT("windowHeight"), Picture.Height);
				Fields->SetNumberField(TEXT("frame"), static_cast<double>(Picture.Frame));
				Fields->SetBoolField(TEXT("paused"), bPaused);
				if (Shot.Encoding.Region.Area() > 0)
				{
					Fields->SetNumberField(TEXT("x"), Image.Shown.Min.X);
					Fields->SetNumberField(TEXT("y"), Image.Shown.Min.Y);
					Fields->SetNumberField(TEXT("regionWidth"), Image.Shown.Width());
					Fields->SetNumberField(TEXT("regionHeight"), Image.Shown.Height());
				}
				Answer(Shot.Id, Fields);
				const uint32 Id = static_cast<uint32>(Shot.Id);
				const uint8 Header[] = { static_cast<uint8>(Id), static_cast<uint8>(Id >> 8), static_cast<uint8>(Id >> 16), static_cast<uint8>(Id >> 24) };
				Connection.Send(FWasdConnection::EKind::Image, Header, Image.Bytes);
			}
			--*Running;
		});
		Shots.RemoveAt(Index);
	}
}

void FWasdGameHarness::SendStatus(const double Now)
{
	const UWorld* World = FindWorld();
	const FIntPoint Size = WindowSize();
	const FString Map = World == nullptr ? FString() : World->GetOutermost()->GetName();
	const FString State = FString::Printf(TEXT("%d %s %d %d %d"), IsPaused(), *Map, FWasdInput::IsCaptured(), Size.X, Size.Y);
	const double Elapsed = Now - LastStatusAt;
	if (State == LastStatus && Elapsed < StatusSeconds)
	{
		return;
	}
	if (Elapsed >= StatusSeconds)
	{
		Fps = LastStatusFrame == 0 ? 0 : static_cast<double>(GFrameCounter - LastStatusFrame) / Elapsed;
		LastStatusFrame = GFrameCounter;
		LastStatusAt = Now;
	}
	LastStatus = State;
	const TSharedRef<FJsonObject> Status = PauseState();
	Status->SetStringField(TEXT("type"), TEXT("status"));
	Status->SetNumberField(TEXT("fps"), FMath::RoundToDouble(Fps * 10) / 10);
	Status->SetStringField(TEXT("scene"), Map);
	Status->SetNumberField(TEXT("mouseMode"), FWasdInput::IsCaptured() ? MouseCaptured : MouseVisible);
	Status->SetNumberField(TEXT("width"), Size.X);
	Status->SetNumberField(TEXT("height"), Size.Y);
	Status->SetNumberField(TEXT("droppedLogs"), DroppedLogs());
	Connection.Send(Status);
}

bool FWasdGameHarness::IsPaused() const
{
	const UWorld* World = FindWorld();
	return World != nullptr && World->IsPaused();
}

TSharedRef<FJsonObject> FWasdGameHarness::PauseState() const
{
	const TSharedRef<FJsonObject> Fields = MakeShared<FJsonObject>();
	Fields->SetBoolField(TEXT("paused"), IsPaused());
	Fields->SetNumberField(TEXT("frame"), static_cast<double>(GFrameCounter));
	return Fields;
}

bool FWasdGameHarness::SetPaused(const bool bPaused, FString& Error)
{
	UWorld* World = FindWorld();
	AWorldSettings* Settings = World == nullptr ? nullptr : World->GetWorldSettings();
	if (Settings == nullptr)
	{
		Error = TEXT("the game has not loaded its map yet");
		return false;
	}
	if (!bPaused)
	{
		Settings->SetPauserPlayerState(nullptr);
		return true;
	}
	const APlayerController* Player = GEngine->GetFirstLocalPlayerController(World);
	APlayerState* Pauser = Player == nullptr ? nullptr : Player->PlayerState;
	if (const AGameStateBase* State = World->GetGameState(); Pauser == nullptr && State != nullptr && !State->PlayerArray.IsEmpty())
	{
		Pauser = State->PlayerArray[0];
	}
	if (Pauser == nullptr)
	{
		Error = TEXT("Unreal pauses a game in a player's name, and this one has no player yet");
		return false;
	}
	Settings->SetPauserPlayerState(Pauser);
	return true;
}
