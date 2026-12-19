#include "WasdConnection.h"

#include "Async/Async.h"
#include "HAL/Event.h"
#include "HAL/PlatformProcess.h"
#include "HAL/PlatformTime.h"
#include "IPAddress.h"
#include "Misc/ScopeLock.h"
#include "Policies/CondensedJsonPrintPolicy.h"
#include "Serialization/JsonReader.h"
#include "Serialization/JsonSerializer.h"
#include "Serialization/JsonWriter.h"
#include "SocketSubsystem.h"
#include "Sockets.h"

namespace
{
	constexpr double PumpSeconds = 0.1;
	constexpr double CloseSeconds = 2.0;
	/** How long a thread waits in the socket before it looks whether it must end. */
	constexpr double SocketSeconds = 0.1;
	/** Most bytes that one call reads or sends. */
	constexpr int64 MaxCallBytes = 1024 * 1024;
}

FWasdConnection::FWasdConnection() : Wake(FPlatformProcess::GetSynchEventFromPool(false))
{
}

FWasdConnection::~FWasdConnection()
{
	Close();
	FPlatformProcess::ReturnSynchEventToPool(Wake);
}

bool FWasdConnection::Open(const int32 Port, TFunction<void()> Pump)
{
	ISocketSubsystem* Sockets = ISocketSubsystem::Get(PLATFORM_SOCKETSUBSYSTEM);
	if (Sockets == nullptr)
	{
		return false;
	}
	const TSharedRef<FInternetAddr> Address = Sockets->CreateInternetAddr();
	bool bValid = false;
	Address->SetIp(TEXT("127.0.0.1"), bValid);
	Address->SetPort(Port);
	Socket = Sockets->CreateSocket(NAME_Stream, TEXT("WASD Engine"), Address->GetProtocolType());
	// Nothing ends a wait inside a blocking socket on Windows, so the threads only ever wait for a short time.
	if (!bValid || Socket == nullptr || !Socket->Connect(*Address) || !Socket->SetNonBlocking(true))
	{
		if (Socket != nullptr)
		{
			Sockets->DestroySocket(Socket);
			Socket = nullptr;
		}
		return false;
	}
	Socket->SetNoDelay(true);
	Reader = Async(EAsyncExecution::Thread, [this] { Read(); });
	Writer = Async(EAsyncExecution::Thread, [this, Pump = MoveTemp(Pump)] { Write(Pump); });
	return true;
}

void FWasdConnection::Close()
{
	if (Socket == nullptr)
	{
		return;
	}
	bClosing = true;
	Wake->Trigger();
	Writer.WaitFor(FTimespan::FromSeconds(CloseSeconds));
	bEnding = true;
	Writer.Wait();
	Reader.Wait();
	Socket->Close();
	ISocketSubsystem::Get(PLATFORM_SOCKETSUBSYSTEM)->DestroySocket(Socket);
	Socket = nullptr;
}

void FWasdConnection::Send(const TSharedRef<FJsonObject>& Message)
{
	FString Text;
	FJsonSerializer::Serialize(Message, TJsonWriterFactory<TCHAR, TCondensedJsonPrintPolicy<TCHAR>>::Create(&Text));
	const FTCHARToUTF8 Utf8(*Text, Text.Len());
	Send(EKind::Json, {}, TConstArrayView64<uint8>(reinterpret_cast<const uint8*>(Utf8.Get()), Utf8.Length()));
}

void FWasdConnection::Send(const EKind Kind, const TConstArrayView<uint8> Header, const TConstArrayView64<uint8> Body)
{
	const int64 Length = 1 + Header.Num() + Body.Num();
	if (bClosing || bLost || Length > MaxMessageBytes)
	{
		return;
	}
	TArray64<uint8> Bytes;
	Bytes.Reserve(4 + Length);
	for (int32 Shift = 0; Shift < 32; Shift += 8)
	{
		Bytes.Add(static_cast<uint8>(Length >> Shift));
	}
	Bytes.Add(static_cast<uint8>(Kind));
	Bytes.Append(Header.GetData(), Header.Num());
	Bytes.Append(Body.GetData(), Body.Num());
	WaitingBytes += Bytes.Num();
	{
		FScopeLock Scope(&Lock);
		Outgoing.Add(MoveTemp(Bytes));
	}
	Wake->Trigger();
}

TSharedPtr<FJsonObject> FWasdConnection::Receive()
{
	TSharedPtr<FJsonObject> Message;
	Received.Dequeue(Message);
	return Message;
}

void FWasdConnection::Read()
{
	TArray64<uint8> Body;
	uint8 Prefix[4];
	while (ReadExactly(Prefix, sizeof(Prefix)))
	{
		const int64 Length = static_cast<int64>(Prefix[0]) | static_cast<int64>(Prefix[1]) << 8 | static_cast<int64>(Prefix[2]) << 16 | static_cast<int64>(Prefix[3]) << 24;
		if (Length < 1 || Length > MaxMessageBytes)
		{
			break;
		}
		Body.SetNumUninitialized(Length);
		if (!ReadExactly(Body.GetData(), Length))
		{
			break;
		}
		if (Body[0] != static_cast<uint8>(EKind::Json))
		{
			continue;
		}
		const FUTF8ToTCHAR Text(reinterpret_cast<const ANSICHAR*>(Body.GetData() + 1), Length - 1);
		TSharedPtr<FJsonObject> Message;
		if (FJsonSerializer::Deserialize(TJsonReaderFactory<TCHAR>::Create(FString::ConstructFromPtrSize(Text.Get(), Text.Length())), Message) && Message.IsValid())
		{
			Received.Enqueue(Message);
		}
	}
	bLost = true;
}

/** @return whether all bytes arrived before the connection ended. */
bool FWasdConnection::ReadExactly(uint8* Data, int64 Bytes)
{
	while (Bytes > 0)
	{
		int32 Got = 0;
		if (bEnding || !Socket->Recv(Data, static_cast<int32>(FMath::Min(Bytes, MaxCallBytes)), Got))
		{
			return false;
		}
		if (Got == 0)
		{
			Socket->Wait(ESocketWaitConditions::WaitForRead, FTimespan::FromSeconds(SocketSeconds));
		}
		Data += Got;
		Bytes -= Got;
	}
	return true;
}

/** @return whether all bytes went out before the connection ended. */
bool FWasdConnection::SendExactly(const TArray64<uint8>& Bytes)
{
	ISocketSubsystem* Sockets = ISocketSubsystem::Get(PLATFORM_SOCKETSUBSYSTEM);
	for (int64 Offset = 0; Offset < Bytes.Num();)
	{
		int32 Sent = 0;
		if (Socket->Send(Bytes.GetData() + Offset, static_cast<int32>(FMath::Min(Bytes.Num() - Offset, MaxCallBytes)), Sent) && Sent > 0)
		{
			Offset += Sent;
			continue;
		}
		if (Sockets->GetLastErrorCode() != SE_EWOULDBLOCK || bEnding || bLost)
		{
			return false;
		}
		Socket->Wait(ESocketWaitConditions::WaitForWrite, FTimespan::FromSeconds(SocketSeconds));
	}
	return true;
}

void FWasdConnection::Write(const TFunction<void()>& Pump)
{
	double LastPump = 0;
	while (true)
	{
		if (const double Now = FPlatformTime::Seconds(); Now - LastPump >= PumpSeconds)
		{
			LastPump = Now;
			Pump();
		}
		TArray<TArray64<uint8>> Batch;
		{
			FScopeLock Scope(&Lock);
			Swap(Batch, Outgoing);
		}
		for (const TArray64<uint8>& Bytes : Batch)
		{
			if (!bLost && !SendExactly(Bytes))
			{
				bLost = true;
			}
			WaitingBytes -= Bytes.Num();
		}
		if (Batch.IsEmpty())
		{
			if (bClosing || bLost)
			{
				return;
			}
			Wake->Wait(FTimespan::FromSeconds(PumpSeconds));
		}
	}
}
