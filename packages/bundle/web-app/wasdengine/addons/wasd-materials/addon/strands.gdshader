// SPDX-License-Identifier: CC0-1.0
// Two-sided ribbons. Write coverage into depth so front locks can cross the cheek, collar and each other.
shader_type spatial;
render_mode cull_disabled, alpha_to_coverage;

uniform sampler2D picture : source_color, filter_linear_mipmap_anisotropic;
uniform bool parted = false;
varying vec3 fiber;
varying float variation;

void fragment() {
	vec4 sample_color = texture(picture, UV);
	// Feather roots as they emerge from the scalp, and taper the exposed ends.
	float fade = parted ? 0.115 : 0.23;
	ALPHA = sample_color.a * smoothstep(0.0, fade, min(UV.y, 1.0 - UV.y));
	ALPHA_SCISSOR_THRESHOLD = 0.36;
	ALPHA_ANTIALIASING_EDGE = 0.28;
	ALPHA_TEXTURE_COORDINATE = UV * vec2(textureSize(picture, 0));
	fiber = dot(BINORMAL, BINORMAL) > 0.0001 ? normalize(BINORMAL) : vec3(0.0, 1.0, 0.0);
	variation = COLOR.g;
	ALBEDO = sample_color.rgb * (0.19 + 0.29 * variation);
	ROUGHNESS = 0.63;
	SPECULAR = 0.16;
}

void light() {
	// Diffuse light spreads around each lock. Cuticle highlights run across the direction of growth.
	float longitudinal = dot(fiber, LIGHT);
	float diffuse = sqrt(max(0.0, 1.0 - longitudinal * longitudinal));
	float wrap = clamp(0.44 + dot(NORMAL, LIGHT) * 0.56, 0.0, 1.0);
	DIFFUSE_LIGHT += mix(wrap, diffuse, 0.44) * ATTENUATION * LIGHT_COLOR / PI;
	float angle = dot(fiber, normalize(VIEW + LIGHT)) + (variation - 0.74) * 0.32;
	float satin = exp(-21.0 * (angle + 0.16) * (angle + 0.16));
	float glint = exp(-73.0 * (angle - 0.06) * (angle - 0.06));
	SPECULAR_LIGHT += (ALBEDO * satin * 0.15 + vec3(0.006 * glint)) * (0.3 + wrap) * ATTENUATION * LIGHT_COLOR;
}
