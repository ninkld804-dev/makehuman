using UnrealBuildTool;

public class WasdGameTarget : TargetRules
{
	public WasdGameTarget(TargetInfo Target) : base(Target)
	{
		Type = TargetType.Game;
		DefaultBuildSettings = BuildSettingsVersion.Latest;
		IncludeOrderVersion = EngineIncludeOrderVersion.Latest;
		ExtraModuleNames.Add("WasdGame");
	}
}
