#include "WasdPython.h"

#include "Dom/JsonObject.h"
#include "Engine/World.h"
#include "IPythonScriptPlugin.h"
#include "Misc/Base64.h"
#include "Serialization/JsonReader.h"
#include "Serialization/JsonSerializer.h"

namespace
{
	constexpr int32 MaxOutputLines = 400;

	/** Defines `_wasd_run`, which answers with JSON as hexadecimal digits, so that no character of it needs escaping. */
	const TCHAR* Prelude = TEXT(R"(
import ast as _wasd_ast, base64 as _wasd_base64, json as _wasd_json, math as _wasd_math, traceback as _wasd_traceback, types as _wasd_types
import unreal
_wasd_scope = {'__name__': '__wasd__', 'unreal': unreal}

def _wasd_struct(value, depth):
    kind = type(value)
    fields = {}
    for name in dir(kind):
        if isinstance(getattr(kind, name), _wasd_types.GetSetDescriptorType) and not name.startswith('_'):
            field = getattr(value, name)
            # Unreal's own numbers, such as a position, have more digits than mean anything.
            fields[name] = float('%.7g' % field) if isinstance(field, float) and _wasd_math.isfinite(field) else _wasd_value(field, depth + 1)
    return fields if 0 < len(fields) <= 40 else str(value)

def _wasd_value(value, depth=0):
    if value is None or isinstance(value, (bool, int, str)):
        return value
    if isinstance(value, float):
        return value if _wasd_math.isfinite(value) else repr(value)
    try:
        if isinstance(value, unreal.Object):
            return value.get_path_name()
        if isinstance(value, unreal.EnumBase):
            return value.name
        if isinstance(value, unreal.StructBase) and depth < 6:
            return _wasd_struct(value, depth)
    except Exception:
        # An object that is gone, or a struct that hides a field from Python.
        return str(value)
    if depth < 6:
        if isinstance(value, (dict, unreal.Map)):
            return {str(key): _wasd_value(item, depth + 1) for key, item in value.items()}
        if isinstance(value, (list, tuple, set, frozenset, unreal.Array, unreal.FixedArray, unreal.Set)):
            return [_wasd_value(item, depth + 1) for item in value]
    return str(value)

def _wasd_run(code, world):
    _wasd_scope['world'] = unreal.find_object(None, world) if world else None
    answer = {'value': None}
    try:
        tree = _wasd_ast.parse(_wasd_base64.b64decode(code).decode('utf-8'), '<code>', 'exec')
        last = None
        if tree.body and isinstance(tree.body[-1], _wasd_ast.Expr):
            last = _wasd_ast.Expression(tree.body.pop().value)
        exec(compile(tree, '<code>', 'exec'), _wasd_scope)
        if last is not None:
            answer['value'] = _wasd_value(eval(compile(last, '<code>', 'eval'), _wasd_scope))
    except BaseException as error:
        frames = error.__traceback__
        while frames is not None and frames.tb_frame.f_code.co_filename != '<code>':
            frames = frames.tb_next
        answer = {'error': ''.join(_wasd_traceback.format_exception(type(error), error, frames)).strip()}
    return _wasd_json.dumps(answer).encode('utf-8').hex()
)");

	bool RunPrelude(IPythonScriptPlugin& Python)
	{
		static bool bRan = false;
		if (!bRan)
		{
			FPythonCommandEx Command;
			Command.ExecutionMode = EPythonCommandExecutionMode::ExecuteFile;
			Command.FileExecutionScope = EPythonFileExecutionScope::Public;
			Command.Command = Prelude;
			bRan = Python.ExecPythonCommandEx(Command);
		}
		return bRan;
	}
}

FWasdPythonResult RunWasdPython(const FString& Code, const UWorld* World)
{
	FWasdPythonResult Result;
	IPythonScriptPlugin* Python = FModuleManager::LoadModulePtr<IPythonScriptPlugin>(TEXT("PythonScriptPlugin"));
	if (Python == nullptr || (!Python->IsPythonInitialized() && !(Python->ForceEnablePythonAtRuntime() && Python->IsPythonInitialized())))
	{
		Result.Error = TEXT("Unreal's Python is not available in this process.");
		return Result;
	}
	if (!RunPrelude(*Python))
	{
		Result.Error = TEXT("Unreal's Python could not get ready to run code.");
		return Result;
	}
	const FTCHARToUTF8 Utf8(*Code, Code.Len());
	FPythonCommandEx Command;
	Command.ExecutionMode = EPythonCommandExecutionMode::EvaluateStatement;
	Command.Flags = EPythonCommandFlags::Unattended;
	Command.Command = FString::Printf(TEXT("_wasd_run('%s', '%s')"),
		*FBase64::Encode(reinterpret_cast<const uint8*>(Utf8.Get()), Utf8.Length()),
		World == nullptr ? TEXT("") : *World->GetPathName().ReplaceCharWithEscapedChar());
	const bool bRan = Python->ExecPythonCommandEx(Command);
	for (const FPythonLogOutputEntry& Entry : Command.LogOutput)
	{
		if (Result.Output.Num() < MaxOutputLines)
		{
			Result.Output.Add(Entry.Output.TrimEnd());
		}
	}
	if (!bRan)
	{
		Result.Error = Command.CommandResult;
		return Result;
	}
	const FString Hex = Command.CommandResult.TrimQuotes().Replace(TEXT("'"), TEXT(""));
	TArray<uint8> Bytes;
	Bytes.SetNumUninitialized(Hex.Len() / 2);
	HexToBytes(Hex, Bytes.GetData());
	const FUTF8ToTCHAR Text(reinterpret_cast<const ANSICHAR*>(Bytes.GetData()), Bytes.Num());
	TSharedPtr<FJsonObject> Answer;
	if (!FJsonSerializer::Deserialize(TJsonReaderFactory<TCHAR>::Create(FString::ConstructFromPtrSize(Text.Get(), Text.Length())), Answer) || !Answer.IsValid())
	{
		Result.Error = TEXT("The code's result could not be read.");
		return Result;
	}
	Answer->TryGetStringField(TEXT("error"), Result.Error);
	Result.Value = Answer->TryGetField(TEXT("value"));
	return Result;
}
