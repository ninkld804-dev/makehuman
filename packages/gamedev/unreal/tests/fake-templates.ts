/** A small copy of what Epic's templates look like, for the specs that create projects. */
import { writeFiles } from './scratch.ts'

const DEFS = (more: string): string => `﻿[/Script/GameProjectGeneration.TemplateProjectDefs]\nFoldersToIgnore="Binaries"\nFoldersToIgnore=Media\nFilesToIgnore="%TEMPLATENAME%.uproject"\nFilesToIgnore=Config/TemplateDefs.ini\n${more}`

const ENGINE_INI = `﻿[/Script/EngineSettings.GameMapsSettings]
GameDefaultMap=/Game/ThirdPerson/Lvl_ThirdPerson.Lvl_ThirdPerson

[/Script/Engine.RendererSettings]
r.RayTracing=False
r.ReflectionMethod=2
`

/**
 * Write the templates of a fake engine.
 * @param root - the folder that holds `Engine`.
 */
export async function writeTemplates(root: string): Promise<void> {
  await writeFiles(`${root}/Templates`, {
    // Epic's blank template names an empty list of modules.
    'TP_BlankBP/TP_BlankBP.uproject': '{"FileVersion": 3, "Modules": []}',
    'TP_BlankBP/Config/TemplateDefs.ini': DEFS(''),
    'TP_BlankBP/Config/DefaultEngine.ini': '[/Script/EngineSettings.GameMapsSettings]\nGameDefaultMap=/Engine/Maps/Templates/OpenWorld\n',
    'TP_BlankBP/Config/DefaultGame.ini': '',
    'TP_ThirdPersonBP/TP_ThirdPersonBP.uproject': '﻿{"FileVersion": 3, "Plugins": [{"Name": "StateTree", "Enabled": true}]}',
    'TP_ThirdPersonBP/Config/TemplateDefs.ini': DEFS([
      'SharedContentPacks=(MountName="Characters",DetailLevels=("High"))',
      'SharedContentPacks=(MountName="LevelPrototyping",DetailLevels=("Standard"))',
      'Variants=(Name="Combat",SharedContentPacks=((MountName="Variant_Combat",DetailLevels=("Standard"))))',
      'Variants=(Name="Platforming")',
      'Variants=(Name="All",SharedContentPacks=((MountName="Variant_Combat",DetailLevels=("Standard")),(MountName="Variant_Race",DetailLevels=("Standard"))))',
    ].join('\r\n')),
    'TP_ThirdPersonBP/Config/DefaultEngine.ini': ENGINE_INI,
    'TP_ThirdPersonBP/Config/DefaultGame.ini': '[/Script/EngineSettings.GeneralProjectSettings]\nProjectID=old\n',
    'TP_ThirdPersonBP/Content/ThirdPerson/Lvl_ThirdPerson.umap': 'map of TP_ThirdPersonBP',
    'TP_ThirdPersonBP/Binaries/Mac/old.dylib': 'left out',
    'TP_ThirdPersonBP/Media/TP_ThirdPersonBP.png': 'left out',
    'TP_ThirdPerson/TP_ThirdPerson.uproject': '{"FileVersion": 3, "Modules": [{"Name": "TP_ThirdPerson", "Type": "Runtime"}]}',
    'TP_ThirdPerson/Config/TemplateDefs.ini': DEFS('SharedContentPacks=(MountName="Characters",DetailLevels=("High"))\nVariants=(Name="Combat")\n'),
    'TP_ThirdPerson/Config/DefaultEngine.ini': ENGINE_INI,
    'TP_ThirdPerson/Config/DefaultGame.ini': '[/Script/EngineSettings.GeneralProjectSettings]\nProjectID=old\n',
    'TP_ThirdPerson/Source/TP_ThirdPerson.Target.cs': 'class TP_ThirdPersonTarget',
    'TP_ThirdPerson/Source/TP_ThirdPersonEditor.Target.cs': 'class TP_ThirdPersonEditorTarget',
    'TP_ThirdPerson/Source/TP_ThirdPerson/TP_ThirdPersonCharacter.h': '#include "TP_ThirdPersonCharacter.generated.h"\nclass TP_THIRDPERSON_API ATP_ThirdPersonCharacter; // tp_thirdperson',
    'TP_ThirdPerson/Source/TP_ThirdPerson/TP_ThirdPerson.h': '#pragma once',
    'TP_ThirdPerson/Source/TP_ThirdPerson/Other.h': '#include "Other.generated.h"',
    'TemplateResources/High/Characters/Content/Mannequins/Mesh.uasset': 'mesh',
    'TemplateResources/Standard/Characters/Content/wrong.uasset': 'the lower detail',
    'TemplateResources/Standard/LevelPrototyping/Content/Cube.uasset': 'cube',
    'TemplateResources/Standard/Variant_Combat/Content/Lvl_Combat.umap': 'combat',
    'TemplateResources/Standard/Variant_Race/Content/Maps/Lvl_Race.umap': 'race',
    'TemplateResources/Standard/Variant_Combat/__ExternalActors__/Lvl_Combat/A.uasset': 'actor',
    'TemplateResources/Standard/Variant_Combat/__ExternalObjects__/Lvl_Combat/O.uasset': 'object',
  })
}
