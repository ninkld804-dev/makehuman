#pragma once

#include "Containers/Ticker.h"
#include "CoreMinimal.h"
#include "Dom/JsonObject.h"
#include "WasdConnection.h"
#include "WasdLogs.h"
#include "WasdPython.h"
#include <atomic>

class UWorld;

/**
 * What a game and a windowless editor share toward WASD Engine: the connection, the log, the sign of life while the
 * main loop is busy, and the requests that run console commands and Python. The process quits when the app is gone.
 */
class FWasdHarness
{
public:
	virtual ~FWasdHarness();

	/**
	 * Connect to the app, which hears of this process once it is ready.
	 * @param Port the app's loopback port.
	 * @param Token the secret that the app passed to this process.
	 * @return whether the app accepted the connection.
	 */
	bool Start(int32 Port, const FString& InToken);

protected:
	/**
	 * Get this role ready for the app's requests; called each frame until it is.
	 * @return whether it is ready.
	 */
	virtual bool GetReady() = 0;

	/** Add what this role tells about itself to the first message. */
	virtual void Describe(FJsonObject& Hello) const = 0;

	/** Run once per frame from then on, after the messages that arrived. */
	virtual void Tick(double Now) = 0;

	/** Answer a request of this role. @return whether it knows the type. */
	virtual bool Handle(const FString& Type, int64 Id, const TSharedRef<FJsonObject>& Message) = 0;

	/** The world that console commands and Python code work in. */
	virtual UWorld* FindWorld() const = 0;

	/** Run Python code for the app in that world. */
	virtual FWasdPythonResult RunCode(const FString& Code, UWorld* World) { return RunWasdPython(Code, World); }

	/** Answer a request with fields of its type. */
	void Answer(int64 Id, const TSharedRef<FJsonObject>& Fields);

	/** Answer that a request failed. */
	void Refuse(int64 Id, const FString& Message);

	FWasdConnection Connection;

private:
	bool TickFrame(float);
	void SayHello();
	void Dispatch(const TSharedRef<FJsonObject>& Message);
	void Evaluate(int64 Id, const FJsonObject& Message);
	void Quit();
	void SayGoodbye();
	void SendLogs();
	void SendBusy();

	FString Token;
	TUniquePtr<FWasdLogs> Logs;
	FTSTicker::FDelegateHandle Ticker;
	FDelegateHandle ExitHandle;
	FDelegateHandle MapHandle;
	/** The app knows this process, so it takes messages. */
	std::atomic<bool> bSaidHello{false};
	std::atomic<double> LastFrame{0};
	std::atomic<uint64> LastFrameNumber{0};
	double LastBusy = 0;
	double QuitAt = 0;
	bool bHostQuit = false;
	bool bSaidGoodbye = false;

protected:
	int32 DroppedLogs() const { return Logs.IsValid() ? Logs->Dropped() : 0; }
};
