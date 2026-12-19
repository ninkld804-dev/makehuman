#pragma once

#include "CoreMinimal.h"

class AActor;
class UWorld;

/**
 * Finds the actors of the open level that code changes while this object lives, and marks them as changed. Functions
 * such as SetActorLocation and SetMaterial, which Python calls directly, do not tell the editor, which would then not
 * save the actor.
 */
class FWasdLevelChanges
{
public:
	/** Remember the level's actors; a level that opens later takes its place. */
	explicit FWasdLevelChanges(UWorld* World);

	/** Mark the actors that are no longer as remembered. */
	~FWasdLevelChanges();

private:
	void Remember(UWorld* World);

	TMap<TWeakObjectPtr<AActor>, uint32> Checksums;
	FDelegateHandle OpenedHandle;
};
