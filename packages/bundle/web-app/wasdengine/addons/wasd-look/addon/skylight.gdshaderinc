// SPDX-License-Identifier: CC0-1.0
#include "res://addons/wasd_look/clouds.gdshaderinc"

uniform vec3 towards_sun = vec3(0.0,1.0,0.0);
uniform vec4 cloud_plane;
uniform float cloud_shadows = 0.0;

// Approximate the optical depth along the ray to the sun with one sample
// through the middle of the sky layer. Keep the same phase in mirrored views.
vec3 wasd_daylight(vec3 position) {
	if (cloud_shadows <= 0.0) { return vec3(1.0); }
	vec3 p = (position-cloud_plane.xyz)/cloud_plane.w;
	vec2 ray = towards_sun.xz/(towards_sun.y+0.096);
	vec2 uv = p.xz + ray*max(0.0,1.0-p.y) + vec2(0.073,-0.077);
	float weather = wasd_density(uv*1.055,0.4);
	float cover = smoothstep(-0.095,0.065,weather);
	// Retain cool skylight in shade and warm exposed edges.
	vec3 light = mix(vec3(1.13,1.11,1.04),vec3(0.18,0.27,0.47),cover);
	return mix(vec3(1.0),light,cloud_shadows);
}
