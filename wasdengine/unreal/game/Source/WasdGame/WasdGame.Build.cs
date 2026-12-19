using UnrealBuildTool;

public class WasdGame : ModuleRules
{
	public WasdGame(ReadOnlyTargetRules Target) : base(Target)
	{
		PrivateDependencyModuleNames.Add("Core");
	}
}
