#pragma once

#include "Async/Future.h"
#include "CoreMinimal.h"
#include "Templates/ValueOrError.h"
#include "WasdHarness.h"

/** The windowless editor's side: the tools of Unreal's toolset registry, which edit the project. */
class FWasdEditorHarness final : public FWasdHarness
{
protected:
	virtual bool GetReady() override { return IsReady(); }
	virtual void Describe(FJsonObject& Hello) const override;
	virtual void Tick(double Now) override;
	virtual bool Handle(const FString& Type, int64 Id, const TSharedRef<FJsonObject>& Message) override;
	virtual UWorld* FindWorld() const override;
	virtual FWasdPythonResult RunCode(const FString& Code, UWorld* World) override;

private:
	/** A tool call that waits for the editor, or whose result has not come yet. */
	struct FCall
	{
		int64 Id = 0;
		FString Tool;
		FString Input;
		TFuture<TValueOrError<FString, FString>> Result;
	};

	static bool IsReady();
	void ListTools(int64 Id);

	TArray<FCall> Calls;
	TOptional<bool> bReady;
	double LastStatusAt = 0;
};
