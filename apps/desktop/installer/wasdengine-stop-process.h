// WASD Engine: ends the application that an update replaces when it has not quit by itself. window-frame.cpp includes
// this header after InstallerFindProcess.
#pragma once

// Ends the affected executable's processes, trying for five seconds, and returns InstallerFindProcess's result: 1 once
// none is left, 0 when one could not be ended, and -1 if the process list cannot be read. Another user's or directory's
// same-named application keeps running.
extern "C" __declspec(dllexport) int __cdecl InstallerStopProcess(LPCWSTR executable) {
    WCHAR target[32768];
    const DWORD length = GetLongPathNameW(executable, target, ARRAYSIZE(target));
    const LPCWSTR expected = length > 0 && length < ARRAYSIZE(target) ? target : executable;
    const LPCWSTR separator = wcsrchr(expected, L'\\');
    const LPCWSTR filename = separator ? separator + 1 : expected;
    int result = 0;
    // Until its main process ends, the application replaces child processes that end before it.
    for (int attempt = 0; attempt < 20 && result == 0; ++attempt) {
        const HANDLE snapshot = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0);
        if (snapshot == INVALID_HANDLE_VALUE) return -1;
        PROCESSENTRY32W entry = {};
        entry.dwSize = sizeof(entry);
        for (BOOL present = Process32FirstW(snapshot, &entry); present; present = Process32NextW(snapshot, &entry)) {
            if (_wcsicmp(entry.szExeFile, filename) != 0) continue;
            const HANDLE process = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION | PROCESS_TERMINATE, FALSE, entry.th32ProcessID);
            if (!process) continue;
            WCHAR path[32768];
            DWORD count = ARRAYSIZE(path);
            if (QueryFullProcessImageNameW(process, 0, path, &count) && _wcsicmp(path, expected) == 0) TerminateProcess(process, 1);
            CloseHandle(process);
        }
        CloseHandle(snapshot);
        Sleep(250);
        result = InstallerFindProcess(executable);
    }
    return result;
}
