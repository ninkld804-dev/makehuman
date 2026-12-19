#include "WasdPicture.h"

#include "ImageCore.h"
#include "ImageUtils.h"

namespace
{
	constexpr int32 MaxRegionFactor = 8;
}

bool EncodeWasdPicture(const FWasdPicture& Picture, const FWasdEncoding& Encoding, FWasdImage& Image)
{
	const FIntRect Whole(0, 0, Picture.Width, Picture.Height);
	FIntRect Shown = Encoding.Region.Area() > 0 ? Encoding.Region : Whole;
	Shown.Clip(Whole);
	if (Shown.Area() <= 0)
	{
		return false;
	}
	FImage Part(Shown.Width(), Shown.Height(), ERawImageFormat::BGRA8, EGammaSpace::sRGB);
	for (int32 Row = 0; Row < Shown.Height(); ++Row)
	{
		const int64 From = (static_cast<int64>(Shown.Min.Y + Row) * Picture.Width + Shown.Min.X) * 4;
		FMemory::Memcpy(Part.RawData.GetData() + static_cast<int64>(Row) * Shown.Width() * 4, Picture.Pixels.GetData() + From, static_cast<int64>(Shown.Width()) * 4);
	}
	FImage Scaled;
	const FImage* Final = &Part;
	if (Encoding.MaxWidth > 0 && Part.SizeX > Encoding.MaxWidth)
	{
		const int32 Height = FMath::Max(1, FMath::RoundToInt32(static_cast<double>(Part.SizeY) * Encoding.MaxWidth / Part.SizeX));
		Scaled.Init(Encoding.MaxWidth, Height, ERawImageFormat::BGRA8, EGammaSpace::sRGB);
		FImageCore::ResizeImage(Part, Scaled);
		Final = &Scaled;
	}
	else if (Encoding.Region.Area() > 0 && Encoding.MinWidth >= Part.SizeX * 2)
	{
		const int32 Factor = FMath::Min(Encoding.MinWidth / Part.SizeX, MaxRegionFactor);
		Scaled.Init(Part.SizeX * Factor, Part.SizeY * Factor, ERawImageFormat::BGRA8, EGammaSpace::sRGB);
		FImageCore::ResizeImage(Part, Scaled, FImageCore::EResizeImageFilter::PointSample);
		Final = &Scaled;
	}
	Image.Width = Final->SizeX;
	Image.Height = Final->SizeY;
	Image.Shown = Shown;
	// A negative number sets the compression level of a PNG, and 0 leaves it to Unreal.
	const int32 PngQuality = Encoding.bFast ? -1 : 0;
	return FImageUtils::CompressImage(Image.Bytes, Encoding.bPng ? TEXT("png") : TEXT("jpg"), *Final, Encoding.bPng ? PngQuality : Encoding.Quality);
}
