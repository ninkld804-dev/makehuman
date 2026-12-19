#include "Engine/GameEngine.h"
#include "Framework/Application/SlateApplication.h"
#include "HAL/PlatformMisc.h"
#include "IImageWrapperModule.h"
#include "Misc/CommandLine.h"
#include "Misc/Parse.h"
#include "Modules/ModuleManager.h"
#include "WasdEditorHarness.h"
#include "WasdGameHarness.h"
#if PLATFORM_WINDOWS
#include "Windows/WindowsHWrapper.h"
#endif

DEFINE_LOG_CATEGORY_STATIC(LogWasdEngineModule, Log, All);

/**
 * Starts this process's side of WASD Engine when the app started the process, which `-WasdPort=` and `-WasdToken=` on
 * the command line say. Any other start of Unreal leaves this module idle.
 */
class FWasdEngineModule final : public IModuleInterface
{
public:
	virtual void StartupModule() override
	{
		int32 Port = 0;
		FString Token;
		if (!FParse::Value(FCommandLine::Get(), TEXT("-WasdPort="), Port) || !FParse::Value(FCommandLine::Get(), TEXT("-WasdToken="), Token))
		{
			return;
		}
		RequestFullSpeed();
		Harness = GIsEditor ? MakeUnique<FWasdEditorHarness>() : MakeGame();
		if (Harness.IsValid() && Harness->Start(Port, Token))
		{
			return;
		}
		UE_LOG(LogWasdEngineModule, Error, TEXT("%s"), Harness.IsValid() ? TEXT("WASD Engine, which started this process, does not answer.") : TEXT("The game has no window that WASD Engine can show."));
		GLog->Flush();
		// Nobody could see or stop this process, and it has nothing to save yet. An orderly exit here would still open the game's map.
		FPlatformMisc::RequestExitWithStatus(true, 1, TEXT("WasdEngine"));
	}

	virtual void ShutdownModule() override
	{
		Harness.Reset();
	}

private:
	/**
	 * Windows gives its full speed and exact timers to programs that the user sees or hears. This process shows no window of
	 * its own, so it asks for them.
	 */
	static void RequestFullSpeed()
	{
#if PLATFORM_WINDOWS
		// Windows 10 knows only the first and refuses a request that names both.
		for (const uint32 Throttling : {uint32{PROCESS_POWER_THROTTLING_EXECUTION_SPEED}, uint32{PROCESS_POWER_THROTTLING_IGNORE_TIMER_RESOLUTION}})
		{
			PROCESS_POWER_THROTTLING_STATE State = {};
			State.Version = PROCESS_POWER_THROTTLING_CURRENT_VERSION;
			State.ControlMask = Throttling;
			::SetProcessInformation(::GetCurrentProcess(), ProcessPowerThrottling, &State, sizeof(State));
		}
#endif
	}

	static TUniquePtr<FWasdHarness> MakeGame()
	{
		const UGameEngine* Game = Cast<UGameEngine>(GEngine);
		const TSharedPtr<SWindow> Window = Game == nullptr ? nullptr : Game->GameViewportWindow.Pin();
		if (!Window.IsValid() || !FSlateApplication::IsInitialized())
		{
			return nullptr;
		}
		// Pictures are encoded on other threads, which cannot load the module.
		FModuleManager::LoadModuleChecked<IImageWrapperModule>(TEXT("ImageWrapper"));
		TUniquePtr<FWasdGameHarness> Side = MakeUnique<FWasdGameHarness>(Window.ToSharedRef());
		return Side->HasView() ? MoveTemp(Side) : nullptr;
	}

	TUniquePtr<FWasdHarness> Harness;
};

IMPLEMENT_MODULE(FWasdEngineModule, WasdEngine)
