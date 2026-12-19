#include "WasdHarness.h"

#include "Engine/Engine.h"
#include "Engine/World.h"
#include "GameFramework/PlayerController.h"
#include "HAL/PlatformMisc.h"
#include "HAL/PlatformProcess.h"
#include "HAL/PlatformTime.h"
#include "Misc/App.h"
#include "Misc/CommandLine.h"
#include "Misc/CoreDelegates.h"
#include "Misc/EngineVersion.h"
#include "Misc/OutputDeviceRedirector.h"
#include "Misc/Parse.h"
#include "Misc/StringOutputDevice.h"
#include "UObject/UObjectGlobals.h"

DEFINE_LOG_CATEGORY_STATIC(LogWasdEngine, Log, All);

namespace
{
	constexpr int32 ProtocolVersion = 3;
	/** A main loop that is silent for longer is reported as busy. */
	constexpr double BusySeconds = 1.0;
	/** How long an orderly exit may take before the process ends at once. */
	constexpr double QuitSeconds = 20.0;

	TArray<FString> ProjectLogCategories()
	{
		FString List;
		TArray<FString> Categories;
		FParse::Value(FCommandLine::Get(), TEXT("-WasdLogs="), List, false);
		List.ParseIntoArray(Categories, TEXT(","));
		return Categories;
	}
}

FWasdHarness::~FWasdHarness()
{
	FTSTicker::RemoveTicker(Ticker);
	FCoreDelegates::OnEnginePreExit.Remove(ExitHandle);
	FCoreUObjectDelegates::PreLoadMap.Remove(MapHandle);
	if (Logs.IsValid())
	{
		GLog->RemoveOutputDevice(Logs.Get());
	}
	SayGoodbye();
	Connection.Close();
}

bool FWasdHarness::Start(const int32 Port, const FString& InToken)
{
	Token = InToken;
	Logs = MakeUnique<FWasdLogs>(ProjectLogCategories());
	LastFrame = FPlatformTime::Seconds();
	if (!Connection.Open(Port, [this] { if (bSaidHello) { SendLogs(); SendBusy(); } }))
	{
		return false;
	}
	GLog->AddOutputDevice(Logs.Get());
	Ticker = FTSTicker::GetCoreTicker().AddTicker(FTickerDelegate::CreateRaw(this, &FWasdHarness::TickFrame));
	ExitHandle = FCoreDelegates::OnEnginePreExit.AddRaw(this, &FWasdHarness::SayGoodbye);
	// The first map loads before the first frame, and its actors begin to play while it does.
	MapHandle = FCoreUObjectDelegates::PreLoadMap.AddLambda([this](const FString&) { Logs->ProjectRuns(); });
	return true;
}

void FWasdHarness::SayHello()
{
	const TSharedRef<FJsonObject> Hello = MakeShared<FJsonObject>();
	Hello->SetStringField(TEXT("type"), TEXT("hello"));
	Hello->SetNumberField(TEXT("protocol"), ProtocolVersion);
	Hello->SetStringField(TEXT("token"), Token);
	Hello->SetNumberField(TEXT("pid"), FPlatformProcess::GetCurrentProcessId());
	Hello->SetStringField(TEXT("godot"), FString::Printf(TEXT("Unreal Engine %s"), *FEngineVersion::Current().ToString(EVersionComponent::Patch)));
	Hello->SetStringField(TEXT("project"), FApp::GetProjectName());
	Describe(*Hello);
	Connection.Send(Hello);
	bSaidHello = true;
}

bool FWasdHarness::TickFrame(float)
{
	const double Now = FPlatformTime::Seconds();
	LastFrame = Now;
	LastFrameNumber = GFrameCounter;
	Logs->ProjectRuns();
	if (QuitAt > 0 && Now >= QuitAt)
	{
		FPlatformMisc::RequestExit(true, TEXT("WasdEngine"));
	}
	if (Connection.IsLost() && QuitAt == 0)
	{
		UE_LOG(LogWasdEngine, Display, TEXT("WASD Engine closed the connection; quitting."));
		bSaidGoodbye = true;
		Quit();
	}
	if (!bSaidHello)
	{
		if (QuitAt > 0 || !GetReady())
		{
			return true;
		}
		// Getting ready may have taken long, which no sign of life needs to excuse any more.
		LastFrame = FPlatformTime::Seconds();
		SayHello();
	}
	while (const TSharedPtr<FJsonObject> Message = Connection.Receive())
	{
		Dispatch(Message.ToSharedRef());
	}
	Tick(Now);
	return true;
}

void FWasdHarness::Dispatch(const TSharedRef<FJsonObject>& Message)
{
	FString Type;
	int64 Id = 0;
	Message->TryGetStringField(TEXT("type"), Type);
	Message->TryGetNumberField(TEXT("id"), Id);
	if (Type == TEXT("quit"))
	{
		bHostQuit = true;
		Quit();
	}
	else if (Type == TEXT("eval"))
	{
		Evaluate(Id, *Message);
	}
	else if (!Handle(Type, Id, Message))
	{
		Refuse(Id, FString::Printf(TEXT("WASD Engine does not support %s for Unreal games"), *Type));
	}
}

void FWasdHarness::Evaluate(const int64 Id, const FJsonObject& Message)
{
	const TSharedRef<FJsonObject> Value = MakeShared<FJsonObject>();
	TArray<TSharedPtr<FJsonValue>> Lines;
	FString Source;
	UWorld* World = FindWorld();
	Value->SetField(TEXT("value"), MakeShared<FJsonValueNull>());
	if (Message.TryGetStringField(TEXT("code"), Source))
	{
		const FWasdPythonResult Result = RunCode(Source, World);
		for (const FString& Line : Result.Output)
		{
			Lines.Add(MakeShared<FJsonValueString>(Line));
		}
		if (Result.Value.IsValid())
		{
			Value->SetField(TEXT("value"), Result.Value);
		}
		if (!Result.Error.IsEmpty())
		{
			Value->SetStringField(TEXT("error"), Result.Error);
		}
	}
	else if (Message.TryGetStringField(TEXT("expression"), Source))
	{
		FStringOutputDevice Printed;
		Printed.SetAutoEmitLineTerminator(true);
		Logs->BeginCapture();
		APlayerController* Player = World == nullptr || !World->IsGameWorld() ? nullptr : GEngine->GetFirstLocalPlayerController(World);
		const bool bKnown = Player != nullptr ? Player->GetLocalPlayer() != nullptr && GEngine->Exec(World, *Source, Printed) : GEngine->Exec(World, *Source, Printed);
		// Functions that Blueprints and C++ mark Exec belong to the player, its pawn, the cheat manager, the game mode, and the HUD.
		const bool bAnswered = bKnown || (Player != nullptr && Player->ProcessConsoleExec(*Source, Printed, Player->GetPawn()));
		TArray<FString> Output;
		Printed.ParseIntoArrayLines(Output);
		Output.Append(Logs->EndCapture());
		for (const FString& Line : Output)
		{
			Lines.Add(MakeShared<FJsonValueString>(Line));
		}
		if (!bAnswered)
		{
			Value->SetStringField(TEXT("error"), FString::Printf(TEXT("Unreal knows no console command %s"), *Source));
		}
	}
	Value->SetArrayField(TEXT("output"), Lines);
	const TSharedRef<FJsonObject> Fields = MakeShared<FJsonObject>();
	Fields->SetObjectField(TEXT("value"), Value);
	Fields->SetStringField(TEXT("valueType"), TEXT("result"));
	Answer(Id, Fields);
}

void FWasdHarness::Answer(const int64 Id, const TSharedRef<FJsonObject>& Fields)
{
	// What the request logged belongs to its answer.
	SendLogs();
	Fields->SetStringField(TEXT("type"), TEXT("result"));
	Fields->SetNumberField(TEXT("id"), Id);
	Fields->SetBoolField(TEXT("ok"), true);
	Connection.Send(Fields);
}

void FWasdHarness::Refuse(const int64 Id, const FString& Message)
{
	SendLogs();
	const TSharedRef<FJsonObject> Fields = MakeShared<FJsonObject>();
	Fields->SetStringField(TEXT("type"), TEXT("result"));
	Fields->SetNumberField(TEXT("id"), Id);
	Fields->SetBoolField(TEXT("ok"), false);
	Fields->SetStringField(TEXT("error"), Message);
	Connection.Send(Fields);
}

void FWasdHarness::Quit()
{
	if (QuitAt > 0)
	{
		return;
	}
	QuitAt = FPlatformTime::Seconds() + QuitSeconds;
	SayGoodbye();
	FPlatformMisc::RequestExit(false, TEXT("WasdEngine"));
}

void FWasdHarness::SayGoodbye()
{
	if (bSaidGoodbye || !bSaidHello)
	{
		return;
	}
	bSaidGoodbye = true;
	SendLogs();
	const TSharedRef<FJsonObject> Exit = MakeShared<FJsonObject>();
	Exit->SetStringField(TEXT("type"), TEXT("exit"));
	Exit->SetStringField(TEXT("cause"), bHostQuit ? TEXT("host") : TEXT("game"));
	Connection.Send(Exit);
}

void FWasdHarness::SendLogs()
{
	TArray<TSharedPtr<FJsonValue>> Entries = Logs->Take();
	if (Entries.IsEmpty())
	{
		return;
	}
	const TSharedRef<FJsonObject> Message = MakeShared<FJsonObject>();
	Message->SetStringField(TEXT("type"), TEXT("logs"));
	Message->SetArrayField(TEXT("entries"), Entries);
	Connection.Send(Message);
}

void FWasdHarness::SendBusy()
{
	const double Now = FPlatformTime::Seconds();
	const double Silent = Now - LastFrame;
	if (Silent < BusySeconds || Now - LastBusy < BusySeconds)
	{
		return;
	}
	LastBusy = Now;
	const TSharedRef<FJsonObject> Message = MakeShared<FJsonObject>();
	Message->SetStringField(TEXT("type"), TEXT("busy"));
	Message->SetNumberField(TEXT("frame"), static_cast<double>(LastFrameNumber.load()));
	Message->SetNumberField(TEXT("ms"), FMath::FloorToDouble(Silent * 1000));
	Connection.Send(Message);
}
