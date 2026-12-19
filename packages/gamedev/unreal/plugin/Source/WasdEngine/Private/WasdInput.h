#pragma once

#include "Containers/Map.h"
#include "CoreMinimal.h"
#include "Dom/JsonObject.h"
#include "Input/Events.h"
#include "InputCoreTypes.h"

/** What one event did. */
struct FWasdDelivery
{
	/** Why the event could not be delivered; empty when it was. */
	FString Error;
	/** The key or button that the event now holds down. */
	FKey Pressed;
	/** The key or button that the event let go. */
	FKey Released;
};

/**
 * Delivers the app's input events to the game window through Slate, as a real keyboard, mouse, and gamepad would, so
 * Enhanced Input, the older input system, and interfaces all receive them. Positions are pixels of the game window.
 */
class FWasdInput
{
public:
	/** Deliver one event of the harness protocol. */
	FWasdDelivery Deliver(const FJsonObject& Event);

	/** Let go of a key or button. */
	void Release(const FKey& Key);

	/** Give the game window the keyboard, as a player's first click would. */
	void Focus();

	/** Let go of everything the player controllers believe is held, as when the player leaves the window. */
	void Flush();

	/**
	 * Send the gamepad sticks and triggers that moved or are not at rest, as a gamepad does every frame. Call it once a
	 * frame, after the frame's events: Unreal adds up the values of one axis within a frame.
	 */
	void Tick();

	/** Whether the game hides the pointer and reads only its movement. */
	static bool IsCaptured();

private:
	void Press(const FKey& Key, bool bRepeat);
	void Type(TCHAR Character);
	FWasdDelivery DeliverMouse(const FJsonObject& Event, bool bButton);
	FVector2f ToScreen(double X, double Y) const;
	void MoveTo(const FVector2f& Screen);

	FVector2f Cursor = FVector2f::ZeroVector;
	FVector2f LastPixel = FVector2f::ZeroVector;
	TSet<FKey> Buttons;
	FModifierKeysState Modifiers;
	TMap<FName, float> Axes;
};
