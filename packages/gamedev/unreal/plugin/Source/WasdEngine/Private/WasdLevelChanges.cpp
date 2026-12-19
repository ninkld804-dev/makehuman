#include "WasdLevelChanges.h"

#include "Components/ActorComponent.h"
#include "Editor.h"
#include "Engine/World.h"
#include "EngineUtils.h"
#include "GameFramework/Actor.h"
#include "Serialization/ArchiveObjectCrc32.h"

namespace
{
	/** A checksum of what a saved actor and its components hold, without other objects below them, such as a landscape's textures. */
	class FActorChecksum final : public FArchiveObjectCrc32
	{
	protected:
		virtual bool CustomSerialize(UObject* Object) override
		{
			return !Object->IsA<AActor>() && !Object->IsA<UActorComponent>();
		}
	};

	uint32 ChecksumOf(AActor& Actor)
	{
		return FActorChecksum().Crc32(&Actor);
	}
}

FWasdLevelChanges::FWasdLevelChanges(UWorld* World)
{
	Remember(World);
	OpenedHandle = FEditorDelegates::OnMapOpened.AddLambda([this](const FString&, bool) { Remember(GEditor->GetEditorWorldContext().World()); });
}

FWasdLevelChanges::~FWasdLevelChanges()
{
	FEditorDelegates::OnMapOpened.Remove(OpenedHandle);
	for (const TPair<TWeakObjectPtr<AActor>, uint32>& Entry : Checksums)
	{
		if (AActor* Actor = Entry.Key.Get(); Actor != nullptr && !Actor->GetPackage()->IsDirty() && ChecksumOf(*Actor) != Entry.Value)
		{
			Actor->MarkPackageDirty();
		}
	}
}

void FWasdLevelChanges::Remember(UWorld* World)
{
	Checksums.Reset();
	if (World == nullptr)
	{
		return;
	}
	for (TActorIterator<AActor> Actor(World); Actor; ++Actor)
	{
		if (!Actor->HasAnyFlags(RF_Transient) && !Actor->GetPackage()->IsDirty())
		{
			Checksums.Add(*Actor, ChecksumOf(**Actor));
		}
	}
}
