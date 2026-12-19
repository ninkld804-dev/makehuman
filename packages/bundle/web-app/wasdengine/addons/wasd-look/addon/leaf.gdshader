// SPDX-License-Identifier: CC0-1.0
shader_type spatial;
render_mode cull_disabled;
#include "res://addons/wasd_look/skylight.gdshaderinc"
uniform sampler2D tips : source_color, filter_linear_mipmap_anisotropic, repeat_disable;
uniform bool cutout = false;
uniform bool distant = false;
uniform float wind = 0.035;
varying float vigour;
varying vec3 leaf_position;

void vertex() {
	vec3 p = (MODEL_MATRIX * vec4(VERTEX,1.0)).xyz;
	leaf_position = p;
	vigour = 0.5+0.25*sin(p.x*0.83 + p.z*2.46) + 0.25*sin(p.x*6.51 - p.z*0.94);
	float wave = sin(p.z * 1.7 + p.x + TIME * 1.42) + sin(p.x*3.7 - TIME*2.2)*0.37;
	vec3 drift = vec3(0.86,0.0,0.42)*wave*wind*COLOR.a;
	VERTEX += transpose(MODEL_NORMAL_MATRIX)*drift;
	if (distant) {
		float variation = fract(dot(MODEL_MATRIX[3].xz,vec2(0.137,0.371)));
		COLOR.rgb *= mix(vec3(0.54,0.65,0.69),vec3(1.19,1.24,0.91),variation);
		UV.y += step(0.5,variation)*0.5;
	}
}
void fragment() {
	vec3 leaf = COLOR.rgb * mix(vec3(0.76,0.81,0.77),vec3(1.17,1.08,0.85),vigour);
	float ao = 0.69+0.31*smoothstep(0.02,0.98,COLOR.a);
	if (cutout) {
		vec4 sprig = texture(tips, UV);
		if (sprig.a < (distant ? 0.34 : 0.325)) { discard; }
		leaf *= mix(vec3(0.23),sprig.rgb,0.89) + 0.29;
		ao = mix(ao,1.0,sprig.r*0.51);
		if (!distant) {
			leaf *= mix(vec3(0.78,0.93,0.97), vec3(1.25,1.14,0.85),COLOR.a);
		}
	} else {
		float rib = exp(-abs(UV.x-0.5)*26.0);
		float fibres = sin(UV.x*87.0+UV.y*2.7)*0.044;
		leaf *= 0.94 + rib*0.39 + fibres;
	}
	leaf *= wasd_daylight(leaf_position);
	ALBEDO = leaf;
	AO = ao;
	ROUGHNESS = mix(0.84,0.57,vigour);
	SPECULAR = 0.19;
	EMISSION = leaf * (distant ? 0.135 : 0.104);
	BACKLIGHT = leaf * vec3(0.83,0.76,0.39);
}
