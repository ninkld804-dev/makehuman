#pragma once

#include "Async/Future.h"
#include "Containers/Array.h"
#include "Containers/Queue.h"
#include "CoreMinimal.h"
#include "Dom/JsonObject.h"
#include "HAL/CriticalSection.h"
#include <atomic>

class FEvent;
class FSocket;

/**
 * The loopback connection to WASD Engine, in the frames of its game harness protocol: a 4-byte little-endian length,
 * then that many bytes, a 1-byte kind and its payload. Two threads read and write, so neither direction holds up the game.
 */
class FWasdConnection
{
public:
	/** Largest body of one message, as the app accepts it. */
	static constexpr int64 MaxMessageBytes = 64 * 1024 * 1024;

	/** What a message holds. */
	enum class EKind : uint8
	{
		/** A UTF-8 JSON object. */
		Json = 1,
		/** A streamed frame: u32 number, u16 width, u16 height, and an image file. */
		Frame = 2,
		/** The picture that answers a request: u32 request id and an image file. */
		Image = 3,
	};

	FWasdConnection();
	~FWasdConnection();

	/**
	 * Connect and start both threads.
	 * @param Port the app's port on 127.0.0.1.
	 * @param Pump called from the writing thread at least every 100 ms, also while the game's main loop is busy.
	 * @return whether the app accepted the connection.
	 */
	bool Open(int32 Port, TFunction<void()> Pump);

	/** Send what waits, for at most two seconds, and close. */
	void Close();

	/** Send a JSON message; any thread may call this. */
	void Send(const TSharedRef<FJsonObject>& Message);

	/** Send a message of another kind; any thread may call this. */
	void Send(EKind Kind, TConstArrayView<uint8> Header, TConstArrayView64<uint8> Body);

	/** Take the oldest message that arrived; only one thread may call this. */
	TSharedPtr<FJsonObject> Receive();

	/** Whether the app closed the connection or it broke. */
	bool IsLost() const { return bLost; }

	/** Bytes that wait to be sent, by which a stream of frames leaves frames out for a slow reader. */
	int64 Waiting() const { return WaitingBytes; }

private:
	void Read();
	void Write(const TFunction<void()>& Pump);
	bool ReadExactly(uint8* Data, int64 Bytes);
	bool SendExactly(const TArray64<uint8>& Bytes);

	FSocket* Socket = nullptr;
	TFuture<void> Reader;
	TFuture<void> Writer;
	TQueue<TSharedPtr<FJsonObject>, EQueueMode::Spsc> Received;
	FCriticalSection Lock;
	TArray<TArray64<uint8>> Outgoing;
	FEvent* Wake;
	std::atomic<int64> WaitingBytes{0};
	std::atomic<bool> bLost{false};
	/** No message may be added any more. */
	std::atomic<bool> bClosing{false};
	/** Both threads end now, whatever still waits. */
	std::atomic<bool> bEnding{false};
};
