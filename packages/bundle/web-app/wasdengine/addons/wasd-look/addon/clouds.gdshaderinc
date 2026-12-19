// SPDX-License-Identifier: CC0-1.0
uniform sampler2D cloud_noise : repeat_enable, filter_linear_mipmap;
uniform float clouds : hint_range(0.0, 1.0) = 0.35;
// Where the clouds have drifted to, in turns of the noise. The finer layers move by whole multiples of it, so that
// a turn of 1 is the same sky as 0.
uniform vec2 cloud_offset = vec2(0.0);

// Integrate a finite cloud layer between a flatter base and a turbulent cap.
// Sample the same density toward the sun to light exposed edges and shade hollows.
float wasd_density(vec2 p, float h) {
	const mat2 turn = mat2(vec2(0.8,0.6),vec2(-0.6,0.8));
	vec2 shear = vec2(-0.031,0.018)*h;
	float a = textureLod(cloud_noise, p*0.107+cloud_offset+shear, 0.0).r;
	float b = textureLod(cloud_noise, turn*p*0.317+cloud_offset*2.0+vec2(0.37,0.11)-shear, 0.0).r;
	float c = textureLod(cloud_noise, p*0.987+cloud_offset*3.0+vec2(0.71,0.53)+shear*3.1, 0.0).r;
	float d = textureLod(cloud_noise, turn*p*2.31+cloud_offset*5.0+shear*5.0, 0.0).r;
	float lacy = textureLod(cloud_noise, turn*p*5.78+cloud_offset*7.0-h*0.17,0.0).r;
	float weather = a*0.53 + b*0.231 + c*0.137 + d*0.064 + lacy*0.038;
	float profile = 0.18*h*h + 0.11*exp(-h*15.0);
	return weather-mix(0.75,0.23,clouds)-profile;
}
