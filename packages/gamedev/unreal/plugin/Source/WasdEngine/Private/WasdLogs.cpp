#include "WasdLogs.h"

#include "Dom/JsonObject.h"
#include "HAL/PlatformTLS.h"
#include "Misc/ScopeLock.h"

namespace
{
	constexpr int32 MaxEntries = 2000;
	constexpr int32 MaxCaptured = 400;
	constexpr int32 MaxMessageLength = 16384;

	/** Whether a warning is about the engine itself, whatever the project does. */
	bool IsEngineNoise(const FName& Category, const TCHAR* Text)
	{
		static const TSet<FName> Categories = {
			TEXT("LogEditorDataStorageUI"), TEXT("LogGenericPlatformMisc"), TEXT("LogModelContextProtocol"), TEXT("LogTextureGraph"),
		};
		const auto Says = [&Category, Text](const TCHAR* Source, const FStringView Start) {
			return Category == Source && FStringView(Text).StartsWith(Start);
		};
		return Categories.Contains(Category)
			// How long the engine worked, such as "Took 162.68ms to ProcessLoadedPackages"; LogStreaming also says which assets are missing.
			|| Says(TEXT("LogStreaming"), TEXTVIEW("Took "))
			// A Mac says it at every start with sound, and the sound plays.
			|| Says(TEXT("LogAudioMixerAudioUnit"), TEXTVIEW("Error querying Sample Rate"));
	}
}

FWasdLogs::FWasdLogs(const TArray<FString>& ProjectCategories) : Own({ TEXT("LogBlueprintUserMessages"), TEXT("LogTemp") })
{
	for (const FString& Category : ProjectCategories)
	{
		Own.Add(FName(Category));
	}
}

void FWasdLogs::Serialize(const TCHAR* Text, const ELogVerbosity::Type Verbosity, const FName& Category)
{
	const ELogVerbosity::Type Level = static_cast<ELogVerbosity::Type>(Verbosity & ELogVerbosity::VerbosityMask);
	if (Verbosity == ELogVerbosity::SetColor || Level == ELogVerbosity::NoLogging)
	{
		return;
	}
	FScopeLock Scope(&Lock);
	if (CapturingThread.IsSet() && CapturingThread.GetValue() == FPlatformTLS::GetCurrentThreadId() && Captured.Num() < MaxCaptured)
	{
		Captured.Add(FString(Text).Left(MaxMessageLength));
	}
	const bool bError = Level <= ELogVerbosity::Error;
	const bool bWarning = Level == ELogVerbosity::Warning && !IsEngineNoise(Category, Text);
	const bool bOwn = bProjectRuns && Level > ELogVerbosity::Warning && Level <= ELogVerbosity::Log && Own.Contains(Category);
	if (!bError && !bWarning && !bOwn)
	{
		return;
	}
	if (Entries.Num() >= MaxEntries)
	{
		++DroppedEntries;
		return;
	}
	Entries.Add({ bError ? TEXT("error") : bWarning ? TEXT("warning") : TEXT("stdout"),
		FString::Printf(TEXT("%s: %s"), *Category.ToString(), *FString(Text).Left(MaxMessageLength)) });
}

TArray<TSharedPtr<FJsonValue>> FWasdLogs::Take()
{
	TArray<FEntry> Taken;
	{
		FScopeLock Scope(&Lock);
		Swap(Taken, Entries);
	}
	TArray<TSharedPtr<FJsonValue>> Values;
	Values.Reserve(Taken.Num());
	for (const FEntry& Entry : Taken)
	{
		const TSharedRef<FJsonObject> Object = MakeShared<FJsonObject>();
		Object->SetStringField(TEXT("level"), Entry.Level);
		Object->SetStringField(TEXT("message"), Entry.Message);
		Values.Add(MakeShared<FJsonValueObject>(Object));
	}
	return Values;
}

int32 FWasdLogs::Dropped() const
{
	FScopeLock Scope(&Lock);
	return DroppedEntries;
}

void FWasdLogs::BeginCapture()
{
	FScopeLock Scope(&Lock);
	Captured.Reset();
	CapturingThread = FPlatformTLS::GetCurrentThreadId();
}

TArray<FString> FWasdLogs::EndCapture()
{
	FScopeLock Scope(&Lock);
	CapturingThread.Reset();
	return MoveTemp(Captured);
}
