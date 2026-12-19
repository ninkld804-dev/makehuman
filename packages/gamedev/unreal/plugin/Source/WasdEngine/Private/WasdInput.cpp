#include "WasdInput.h"

#include "Engine/Engine.h"
#include "Engine/GameViewportClient.h"
#include "Engine/World.h"
#include "Framework/Application/SlateApplication.h"
#include "GameFramework/InputDeviceSubsystem.h"
#include "GameFramework/PlayerController.h"
#include "GenericPlatform/GenericPlatformInputDeviceMapper.h"
#include "Slate/SceneViewport.h"
#include "Widgets/SViewport.h"
#include "Widgets/SWindow.h"

namespace
{
	/** Key names that the app and Unreal write differently, in lower case without spaces, underscores, or hyphens. */
	const TMap<FString, FKey>& KeyAliases()
	{
		static const TMap<FString, FKey> Aliases = {
			{ TEXT("0"), EKeys::Zero }, { TEXT("1"), EKeys::One }, { TEXT("2"), EKeys::Two }, { TEXT("3"), EKeys::Three }, { TEXT("4"), EKeys::Four },
			{ TEXT("5"), EKeys::Five }, { TEXT("6"), EKeys::Six }, { TEXT("7"), EKeys::Seven }, { TEXT("8"), EKeys::Eight }, { TEXT("9"), EKeys::Nine },
			{ TEXT("space"), EKeys::SpaceBar }, { TEXT("esc"), EKeys::Escape }, { TEXT("return"), EKeys::Enter }, { TEXT("del"), EKeys::Delete },
			{ TEXT("shift"), EKeys::LeftShift }, { TEXT("ctrl"), EKeys::LeftControl }, { TEXT("control"), EKeys::LeftControl },
			{ TEXT("alt"), EKeys::LeftAlt }, { TEXT("option"), EKeys::LeftAlt }, { TEXT("meta"), EKeys::LeftCommand },
			{ TEXT("command"), EKeys::LeftCommand }, { TEXT("cmd"), EKeys::LeftCommand }, { TEXT("windows"), EKeys::LeftCommand },
			{ TEXT("arrowleft"), EKeys::Left }, { TEXT("arrowright"), EKeys::Right }, { TEXT("arrowup"), EKeys::Up }, { TEXT("arrowdown"), EKeys::Down },
			{ TEXT("minus"), EKeys::Hyphen }, { TEXT("equal"), EKeys::Equals }, { TEXT("bracketleft"), EKeys::LeftBracket }, { TEXT("bracketright"), EKeys::RightBracket },
			{ TEXT("quoteleft"), EKeys::Tilde }, { TEXT("backquote"), EKeys::Tilde }, { TEXT("quote"), EKeys::Apostrophe },
			{ TEXT("kp0"), EKeys::NumPadZero }, { TEXT("kp1"), EKeys::NumPadOne }, { TEXT("kp2"), EKeys::NumPadTwo }, { TEXT("kp3"), EKeys::NumPadThree },
			{ TEXT("kp4"), EKeys::NumPadFour }, { TEXT("kp5"), EKeys::NumPadFive }, { TEXT("kp6"), EKeys::NumPadSix }, { TEXT("kp7"), EKeys::NumPadSeven },
			{ TEXT("kp8"), EKeys::NumPadEight }, { TEXT("kp9"), EKeys::NumPadNine }, { TEXT("kpadd"), EKeys::Add }, { TEXT("kpsubtract"), EKeys::Subtract },
			{ TEXT("kpmultiply"), EKeys::Multiply }, { TEXT("kpdivide"), EKeys::Divide }, { TEXT("kpperiod"), EKeys::Decimal }, { TEXT("kpenter"), EKeys::Enter },
		};
		return Aliases;
	}

	/** The keys that the app's window sends by Godot's number, whose names differ between platforms. */
	constexpr int32 AltKeycode = 4194328;
	constexpr int32 MetaKeycode = 4194327;

	FKey FindKey(const FString& Name)
	{
		FString Compact = Name.TrimStartAndEnd().ToLower();
		Compact.RemoveFromStart(TEXT("key_"));
		Compact.ReplaceInline(TEXT(" "), TEXT(""));
		Compact.ReplaceInline(TEXT("_"), TEXT(""));
		Compact.ReplaceInline(TEXT("-"), TEXT(""));
		if (const FKey* Alias = KeyAliases().Find(Compact))
		{
			return *Alias;
		}
		TArray<FKey> Keys;
		EKeys::GetAllKeys(Keys);
		const FKey* Found = Keys.FindByPredicate([&Compact](const FKey& Key) { return Key.ToString().Replace(TEXT("_"), TEXT("")).Equals(Compact, ESearchCase::IgnoreCase); });
		return Found == nullptr ? FKey() : *Found;
	}

	FKey FindMouseButton(const FString& Name)
	{
		if (Name == TEXT("left")) return EKeys::LeftMouseButton;
		if (Name == TEXT("right")) return EKeys::RightMouseButton;
		if (Name == TEXT("middle")) return EKeys::MiddleMouseButton;
		if (Name == TEXT("xbutton1")) return EKeys::ThumbMouseButton;
		if (Name == TEXT("xbutton2")) return EKeys::ThumbMouseButton2;
		return FKey();
	}

	/** Gamepad buttons and axes by the numbers of SDL's layout, which the protocol uses. */
	const FKey GamepadButtons[] = {
		EKeys::Gamepad_FaceButton_Bottom, EKeys::Gamepad_FaceButton_Right, EKeys::Gamepad_FaceButton_Left, EKeys::Gamepad_FaceButton_Top,
		EKeys::Gamepad_Special_Left, FKey(), EKeys::Gamepad_Special_Right, EKeys::Gamepad_LeftThumbstick, EKeys::Gamepad_RightThumbstick,
		EKeys::Gamepad_LeftShoulder, EKeys::Gamepad_RightShoulder, EKeys::Gamepad_DPad_Up, EKeys::Gamepad_DPad_Down, EKeys::Gamepad_DPad_Left,
		EKeys::Gamepad_DPad_Right,
	};
	const FKey GamepadAxes[] = {
		EKeys::Gamepad_LeftX, EKeys::Gamepad_LeftY, EKeys::Gamepad_RightX, EKeys::Gamepad_RightY, EKeys::Gamepad_LeftTriggerAxis, EKeys::Gamepad_RightTriggerAxis,
	};

	double Number(const FJsonObject& Event, const TCHAR* Field, const double Default = 0)
	{
		double Value = Default;
		Event.TryGetNumberField(Field, Value);
		return Value;
	}

	bool Flag(const FJsonObject& Event, const TCHAR* Field, const bool bDefault)
	{
		bool bValue = bDefault;
		Event.TryGetBoolField(Field, bValue);
		return bValue;
	}

	FString Text(const FJsonObject& Event, const TCHAR* Field)
	{
		FString Value;
		Event.TryGetStringField(Field, Value);
		return Value;
	}
}

FWasdDelivery FWasdInput::Deliver(const FJsonObject& Event)
{
	const FString Kind = Text(Event, TEXT("kind"));
	const bool bShift = Flag(Event, TEXT("shift"), false);
	const bool bControl = Flag(Event, TEXT("ctrl"), false);
	const bool bAlt = Flag(Event, TEXT("alt"), false);
	const bool bCommand = Flag(Event, TEXT("meta"), false);
	Modifiers = FModifierKeysState(bShift, false, bControl, false, bAlt, false, bCommand, false, false);
	const bool bPressed = Flag(Event, TEXT("pressed"), true);
	if (Kind == TEXT("key"))
	{
		FKey Key;
		if (const FString Name = Text(Event, TEXT("key")); !Name.IsEmpty())
		{
			Key = FindKey(Name);
			if (!Key.IsValid())
			{
				return { FString::Printf(TEXT("unknown key %s; name a key as Unreal does, such as W, SpaceBar, LeftShift, Left, or Enter"), *Name) };
			}
		}
		else if (const int32 Keycode = static_cast<int32>(Number(Event, TEXT("keycode"))); Keycode == AltKeycode || Keycode == MetaKeycode)
		{
			Key = Keycode == AltKeycode ? EKeys::LeftAlt : EKeys::LeftCommand;
		}
		else
		{
			return { TEXT("key events need a key") };
		}
		if (!bPressed)
		{
			Release(Key);
			return { FString(), FKey(), Key };
		}
		Press(Key, Flag(Event, TEXT("echo"), false));
		// Only a press that types a character brings one, also with Ctrl and Alt down, as Windows reports AltGr.
		if (const int32 Unicode = static_cast<int32>(Number(Event, TEXT("unicode"))); Unicode >= 32 && Unicode != 127 && Unicode <= MAX_uint16)
		{
			Type(static_cast<TCHAR>(Unicode));
		}
		return { FString(), Key };
	}
	if (Kind == TEXT("text"))
	{
		for (const TCHAR Character : Text(Event, TEXT("text")))
		{
			if (Character == TEXT('\n') || Character == TEXT('\b') || Character == TEXT('\t'))
			{
				const FKey Key = Character == TEXT('\n') ? EKeys::Enter : Character == TEXT('\b') ? EKeys::BackSpace : EKeys::Tab;
				Press(Key, false);
				Release(Key);
				continue;
			}
			Type(Character);
		}
		return {};
	}
	if (Kind == TEXT("mouse_button") || Kind == TEXT("mouse_motion"))
	{
		return DeliverMouse(Event, Kind == TEXT("mouse_button"));
	}
	if (Kind == TEXT("joy_button"))
	{
		const int32 Button = static_cast<int32>(Number(Event, TEXT("button"), -1));
		if (Button < 0 || Button >= UE_ARRAY_COUNT(GamepadButtons) || !GamepadButtons[Button].IsValid())
		{
			return { FString::Printf(TEXT("unknown gamepad button %d"), Button) };
		}
		const FKey Key = GamepadButtons[Button];
		if (!bPressed)
		{
			Release(Key);
			return { FString(), FKey(), Key };
		}
		Press(Key, false);
		return { FString(), Key };
	}
	if (Kind == TEXT("joy_axis"))
	{
		const int32 Axis = static_cast<int32>(Number(Event, TEXT("axis"), -1));
		if (Axis < 0 || Axis >= UE_ARRAY_COUNT(GamepadAxes))
		{
			return { FString::Printf(TEXT("unknown gamepad axis %d"), Axis) };
		}
		const float Value = static_cast<float>(FMath::Clamp(Number(Event, TEXT("value")), -1.0, 1.0));
		// Down is positive in the protocol and negative in Unreal.
		const bool bVertical = Axis == 1 || Axis == 3;
		Axes.Add(GamepadAxes[Axis].GetFName(), bVertical ? -Value : Value);
		return {};
	}
	if (Kind == TEXT("focus"))
	{
		if (!Flag(Event, TEXT("focused"), true))
		{
			Flush();
		}
		return {};
	}
	return { FString::Printf(TEXT("Unreal games take key, text, mouse, and gamepad events, not %s"), Kind.IsEmpty() ? TEXT("an event without a kind") : *Kind) };
}

FWasdDelivery FWasdInput::DeliverMouse(const FJsonObject& Event, const bool bButton)
{
	FSlateApplication& Slate = FSlateApplication::Get();
	const FVector2f Pixel(Number(Event, TEXT("x"), LastPixel.X), Number(Event, TEXT("y"), LastPixel.Y));
	const FVector2f Moved(Number(Event, TEXT("dx"), Pixel.X - LastPixel.X), Number(Event, TEXT("dy"), Pixel.Y - LastPixel.Y));
	LastPixel = Pixel;
	if (IsCaptured())
	{
		if (!bButton && !Moved.IsZero())
		{
			Slate.ProcessMouseMoveEvent(FPointerEvent(Slate.GetUserIndexForMouse(), FSlateApplication::CursorPointerIndex, Cursor, Cursor, Moved, Buttons, Modifiers));
		}
	}
	else
	{
		MoveTo(ToScreen(Pixel.X, Pixel.Y));
	}
	if (!bButton)
	{
		return {};
	}
	const FString Name = Text(Event, TEXT("button"));
	const bool bPressed = Flag(Event, TEXT("pressed"), true);
	if (Name.StartsWith(TEXT("wheel_")))
	{
		const float Factor = static_cast<float>(Number(Event, TEXT("factor"), 1));
		if (bPressed && (Name == TEXT("wheel_up") || Name == TEXT("wheel_down")))
		{
			const float Delta = Name == TEXT("wheel_up") ? Factor : -Factor;
			Slate.ProcessMouseWheelOrGestureEvent(
				FPointerEvent(Slate.GetUserIndexForMouse(), FSlateApplication::CursorPointerIndex, Cursor, Cursor, Buttons, EKeys::Invalid, Delta, Modifiers), nullptr);
		}
		return {};
	}
	const FKey Key = FindMouseButton(Name);
	if (!Key.IsValid())
	{
		return { FString::Printf(TEXT("unknown mouse button %s"), *Name) };
	}
	if (!bPressed)
	{
		Release(Key);
		return { FString(), FKey(), Key };
	}
	Buttons.Add(Key);
	const FPointerEvent Down(Slate.GetUserIndexForMouse(), FSlateApplication::CursorPointerIndex, Cursor, Cursor, Buttons, Key, 0, Modifiers);
	const TSharedPtr<SWindow> Window = GEngine->GameViewport == nullptr ? nullptr : GEngine->GameViewport->GetWindow();
	const TSharedPtr<FGenericWindow> Native = Window.IsValid() ? Window->GetNativeWindow() : nullptr;
	if (Flag(Event, TEXT("double"), false))
	{
		Slate.ProcessMouseButtonDoubleClickEvent(Native, Down);
	}
	else
	{
		Slate.ProcessMouseButtonDownEvent(Native, Down);
	}
	return { FString(), Key };
}

void FWasdInput::Press(const FKey& Key, const bool bRepeat)
{
	FSlateApplication& Slate = FSlateApplication::Get();
	if (Key.IsGamepadKey())
	{
		const IPlatformInputDeviceMapper& Devices = IPlatformInputDeviceMapper::Get();
		Slate.OnControllerButtonPressed(Key.GetFName(), Devices.GetPrimaryPlatformUser(), Devices.GetDefaultInputDevice(), bRepeat);
		return;
	}
	const uint32* KeyCode = nullptr;
	const uint32* CharacterCode = nullptr;
	FInputKeyManager::Get().GetCodesFromKey(Key, KeyCode, CharacterCode);
	Slate.ProcessKeyDownEvent(FKeyEvent(Key, Modifiers, Slate.GetUserIndexForKeyboard(), bRepeat, CharacterCode == nullptr ? 0 : *CharacterCode, KeyCode == nullptr ? 0 : *KeyCode));
}

void FWasdInput::Release(const FKey& Key)
{
	FSlateApplication& Slate = FSlateApplication::Get();
	if (Key.IsMouseButton())
	{
		Buttons.Remove(Key);
		Slate.ProcessMouseButtonUpEvent(FPointerEvent(Slate.GetUserIndexForMouse(), FSlateApplication::CursorPointerIndex, Cursor, Cursor, Buttons, Key, 0, Modifiers));
		return;
	}
	if (Key.IsGamepadKey())
	{
		const IPlatformInputDeviceMapper& Devices = IPlatformInputDeviceMapper::Get();
		Slate.OnControllerButtonReleased(Key.GetFName(), Devices.GetPrimaryPlatformUser(), Devices.GetDefaultInputDevice(), false);
		return;
	}
	const uint32* KeyCode = nullptr;
	const uint32* CharacterCode = nullptr;
	FInputKeyManager::Get().GetCodesFromKey(Key, KeyCode, CharacterCode);
	Slate.ProcessKeyUpEvent(FKeyEvent(Key, Modifiers, Slate.GetUserIndexForKeyboard(), false, CharacterCode == nullptr ? 0 : *CharacterCode, KeyCode == nullptr ? 0 : *KeyCode));
}

void FWasdInput::Type(const TCHAR Character)
{
	FSlateApplication& Slate = FSlateApplication::Get();
	Slate.ProcessKeyCharEvent(FCharacterEvent(Character, Modifiers, static_cast<uint32>(Slate.GetUserIndexForKeyboard()), false));
}

void FWasdInput::Focus()
{
	FSlateApplication::Get().SetAllUserFocusToGameViewport();
}

void FWasdInput::Flush()
{
	Buttons.Reset();
	Axes.Reset();
	const UWorld* World = GEngine->GameViewport == nullptr ? nullptr : GEngine->GameViewport->GetWorld();
	if (World == nullptr)
	{
		return;
	}
	for (FConstPlayerControllerIterator Player = World->GetPlayerControllerIterator(); Player; ++Player)
	{
		if (Player->IsValid() && (*Player)->IsLocalController())
		{
			(*Player)->FlushPressedKeys();
		}
	}
}

void FWasdInput::Tick()
{
	const IPlatformInputDeviceMapper& Devices = IPlatformInputDeviceMapper::Get();
	for (auto Axis = Axes.CreateIterator(); Axis; ++Axis)
	{
		FSlateApplication::Get().OnControllerAnalog(Axis.Key(), Devices.GetPrimaryPlatformUser(), Devices.GetDefaultInputDevice(), Axis.Value());
		if (Axis.Value() == 0)
		{
			Axis.RemoveCurrent();
		}
	}
}

bool FWasdInput::IsCaptured()
{
	UGameViewportClient* Client = GEngine == nullptr ? nullptr : GEngine->GameViewport;
	const FSceneViewport* Viewport = Client == nullptr ? nullptr : Client->GetGameViewport();
	if (Viewport == nullptr || !Viewport->HasMouseCapture())
	{
		return false;
	}
	const APlayerController* Player = GEngine->GetFirstLocalPlayerController(Client->GetWorld());
	return Player != nullptr && !Player->ShouldShowMouseCursor();
}

FVector2f FWasdInput::ToScreen(const double X, const double Y) const
{
	const UGameViewportClient* Client = GEngine->GameViewport;
	const TSharedPtr<SViewport> Widget = Client == nullptr ? nullptr : Client->GetGameViewportWidget();
	if (!Widget.IsValid() || Client->Viewport == nullptr)
	{
		return FVector2f(X, Y);
	}
	const FIntPoint Size = Client->Viewport->GetSizeXY();
	const FGeometry& Geometry = Widget->GetTickSpaceGeometry();
	const FVector2D Local = Geometry.GetLocalSize();
	return FVector2f(Geometry.LocalToAbsolute(FVector2D(X / FMath::Max(1, Size.X) * Local.X, Y / FMath::Max(1, Size.Y) * Local.Y)));
}

void FWasdInput::MoveTo(const FVector2f& Screen)
{
	FSlateApplication& Slate = FSlateApplication::Get();
	const FVector2f Last = Cursor;
	Cursor = Screen;
	Slate.SetCursorPos(FVector2D(Screen));
	Slate.ProcessMouseMoveEvent(FPointerEvent(Slate.GetUserIndexForMouse(), FSlateApplication::CursorPointerIndex, Cursor, Last, Buttons, EKeys::Invalid, 0, Modifiers));
}
