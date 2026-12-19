#pragma once

#include "CoreMinimal.h"
#include "WasdGameView.h"

/** How a picture of the game becomes an image file. */
struct FWasdEncoding
{
	/** PNG, or JPEG with the quality. */
	bool bPng = true;
	/** JPEG quality from 1 to 100. */
	int32 Quality = 80;
	/** Make a PNG as fast as possible rather than as small as Unreal's are. */
	bool bFast = false;
	/** Largest width of the file; a wider picture is scaled down. */
	int32 MaxWidth = 0;
	/** The part of the window to keep, in its pixels; empty keeps all of it. */
	FIntRect Region;
	/** A region narrower than this grows by whole factors, each pixel a square, up to it. */
	int32 MinWidth = 0;
};

/** An encoded picture. */
struct FWasdImage
{
	int32 Width = 0;
	int32 Height = 0;
	/** The part of the window it shows, in window pixels. */
	FIntRect Shown;
	TArray64<uint8> Bytes;
};

/** Crop, scale, and encode a picture; any thread may call this once the ImageWrapper module is loaded. @return whether it worked. */
bool EncodeWasdPicture(const FWasdPicture& Picture, const FWasdEncoding& Encoding, FWasdImage& Image);
