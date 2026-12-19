#include "WasdEditorHarness.h"

#include "AssetRegistry/IAssetRegistry.h"
#include "Engine/Engine.h"
#include "Engine/World.h"
#include "ToolsetRegistry/ToolsetJsonSchema.h"
#include "ToolsetRegistry/ToolsetRegistry.h"
#include "UObject/GarbageCollection.h"
#include "WasdLevelChanges.h"

namespace
{
	constexpr double StatusSeconds = 1.0;
}

void FWasdEditorHarness::Describe(FJsonObject& Hello) const
{
	Hello.SetStringField(TEXT("role"), TEXT("editor"));
}

UWorld* FWasdEditorHarness::FindWorld() const
{
	for (const FWorldContext& Context : GEngine->GetWorldContexts())
	{
		if (Context.WorldType == EWorldType::Editor)
		{
			return Context.World();
		}
	}
	return nullptr;
}

FWasdPythonResult FWasdEditorHarness::RunCode(const FString& Code, UWorld* World)
{
	const FWasdLevelChanges Changes(World);
	return FWasdHarness::RunCode(Code, World);
}

/** Whether the editor takes tool calls: it knows the project's assets and is in no task with a progress dialog. */
bool FWasdEditorHarness::IsReady()
{
	const IAssetRegistry* Assets = IAssetRegistry::Get();
	return Assets != nullptr && !Assets->IsLoadingAssets() && !GIsSlowTask && !IsGarbageCollecting() && UE::ToolsetRegistry::FToolsetRegistry::Get() != nullptr;
}

bool FWasdEditorHarness::Handle(const FString& Type, const int64 Id, const TSharedRef<FJsonObject>& Message)
{
	if (Type == TEXT("tools"))
	{
		ListTools(Id);
		return true;
	}
	if (Type == TEXT("tool"))
	{
		FCall& Call = Calls.Emplace_GetRef();
		Call.Id = Id;
		Message->TryGetStringField(TEXT("tool"), Call.Tool);
		Message->TryGetStringField(TEXT("input"), Call.Input);
		return true;
	}
	return false;
}

void FWasdEditorHarness::ListTools(const int64 Id)
{
	TArray<TSharedPtr<FJsonValue>> Schemas;
	if (const UE::ToolsetRegistry::FToolsetRegistry* Registry = UE::ToolsetRegistry::FToolsetRegistry::Get())
	{
		for (const UE::ToolsetRegistry::FToolsetJsonSchema& Schema : Registry->GetToolsetJsonSchemas())
		{
			if (!Schema.IsEmpty())
			{
				Schemas.Add(MakeShared<FJsonValueObject>(Schema.GetJsonObject()));
			}
		}
	}
	const TSharedRef<FJsonObject> Fields = MakeShared<FJsonObject>();
	Fields->SetArrayField(TEXT("toolsets"), Schemas);
	Answer(Id, Fields);
}

void FWasdEditorHarness::Tick(const double Now)
{
	const bool bNowReady = IsReady();
	// One call at a time: each may change the level and the assets that the next one reads.
	if (!Calls.IsEmpty())
	{
		FCall& Call = Calls[0];
		if (!Call.Result.IsValid() && bNowReady)
		{
			Call.Result = UE::ToolsetRegistry::FToolsetRegistry::Get()->ExecuteTool(Call.Tool, Call.Input);
		}
		if (Call.Result.IsValid() && Call.Result.IsReady())
		{
			const TValueOrError<FString, FString> Result = Call.Result.Consume();
			if (Result.HasError())
			{
				Refuse(Call.Id, Result.GetError());
			}
			else
			{
				const TSharedRef<FJsonObject> Fields = MakeShared<FJsonObject>();
				Fields->SetStringField(TEXT("value"), Result.GetValue());
				Answer(Call.Id, Fields);
			}
			Calls.RemoveAt(0);
		}
	}
	if (bReady != bNowReady || Now - LastStatusAt >= StatusSeconds)
	{
		bReady = bNowReady;
		LastStatusAt = Now;
		const UWorld* World = FindWorld();
		const TSharedRef<FJsonObject> Status = MakeShared<FJsonObject>();
		Status->SetStringField(TEXT("type"), TEXT("status"));
		Status->SetBoolField(TEXT("ready"), bNowReady);
		Status->SetStringField(TEXT("level"), World == nullptr ? FString() : World->GetOutermost()->GetName());
		Connection.Send(Status);
	}
}
