// SPDX-License-Identifier: CC0-1.0
// Local UVs follow the twisted growth rings. Fine vertical fibres split into
// broad, silvered strips on the outside of mature stems.
shader_type spatial;
render_mode cull_disabled;
#include "res://addons/wasd_look/skylight.gdshaderinc"

uniform sampler2D bark : source_color, filter_linear_mipmap_anisotropic, repeat_enable;
uniform sampler2D bark_normal : hint_normal, filter_linear_mipmap_anisotropic, repeat_enable;
uniform sampler2D bark_roughness : filter_linear_mipmap, repeat_enable;
uniform bool use_bark;
uniform bool use_bark_normal;
uniform bool use_bark_roughness;

varying vec3 bark_position;

void vertex() {
	bark_position = (MODEL_MATRIX * vec4(VERTEX,1.0)).xyz;
}

void fragment() {
	float u = UV.x + 0.009*sin(27.0*UV.y+UV.x*7.2) + 0.017*sin(UV.y*8.4+UV.x*14.4);
	// Fade lines finer than the pixel footprint to avoid shimmer in the distance.
	float width = fwidth(u);
	float strips = sin(87.3*u+sin(89.1*u+UV.y*3.0)*1.3);
	float fine = sin(449.0*u+1.8*sin(37.0*u+UV.y*26.0)) * (1.0-smoothstep(0.002,0.009,width));
	float groove = (1.0-smoothstep(-1.0,-0.38,strips)) * (1.0-smoothstep(0.008,0.032,width));
	float age = smoothstep(0.18,0.92,cos(23.3*u+UV.y*2.27)+fine*0.13);
	vec2 uv = vec2(u,UV.y);
	vec3 base = use_bark ? texture(bark,uv).rgb : vec3(0.25,0.116,0.051);
	float gray = dot(base,vec3(0.28,0.57,0.15));
	base = mix(base*vec3(1.05,0.83,0.65), vec3(gray)*vec3(1.29,1.14,1.08),age*0.72);
	ALBEDO = base*wasd_daylight(bark_position)*COLOR.rgb*(1.04+0.16*fine-0.43*groove);
	AO = 1.0-groove*0.41;
	vec2 bump = use_bark_normal ? texture(bark_normal,uv).rg*2.0-1.0 : vec2(0.0);
	bump.x += fine*0.17 + (1.0-smoothstep(0.005,0.032,width))*cos(87.3*u)*0.27;
	NORMAL_MAP = normalize(vec3(bump,1.0))*0.5+0.5;
	ROUGHNESS = use_bark_roughness ? texture(bark_roughness,uv).r : 0.74+0.15*groove+0.045*fine;
	SPECULAR = 0.22;
}
