#pragma once

#include "CoreMinimal.h"
#include "Dom/JsonValue.h"

class UWorld;

/** What a piece of Python code did. */
struct FWasdPythonResult
{
	/** The value of the code's last expression as JSON; null when the code ends with a statement. */
	TSharedPtr<FJsonValue> Value;
	/** The traceback, when the code stopped at an error. */
	FString Error;
	/** What the code printed and logged, in order. */
	TArray<FString> Output;
};

/**
 * Run Python code in this process as a notebook cell: names it defines stay for later code, `unreal` is imported, and
 * `world` is the given world.
 */
FWasdPythonResult RunWasdPython(const FString& Code, const UWorld* World);
