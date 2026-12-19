// SPDX-License-Identifier: CC0-1.0
// One tapered strip per combed curve. Its longitudinal UV follows the tangent.
shader_type spatial;
render_mode cull_disabled;
varying vec3 axis;
varying float depth_tint;

void fragment() {
	vec3 n = FRONT_FACING ? NORMAL : -NORMAL;
	axis = length(BINORMAL) > 0.01 ? normalize(BINORMAL) : vec3(0., 1., 0.);
	// Thin strands can intersect a multisample pixel whose center is outside the triangle.
	float cross_section = clamp(UV.x * 2. - 1., -1., 1.);
	depth_tint = 0.65 + 0.35 * smoothstep(0., 0.45, 1. - UV.y);
	ALBEDO = clamp(COLOR.rgb, vec3(0.), vec3(1.)) * (0.9 - 0.24 * cross_section * cross_section) * depth_tint;
	NORMAL = normalize(n + TANGENT * cross_section * 0.17);
	ROUGHNESS = 0.68;
	SPECULAR = 0.18;
}

void light() {
	float facing = max(0., 0.6 * dot(NORMAL, LIGHT) + 0.4);
	float along = dot(axis, LIGHT);
	float scatter = sqrt(max(1. - along * along, 0.));
	float through = pow(max(dot(-LIGHT, VIEW), 0.), 4.);
	vec3 radiance = ATTENUATION * LIGHT_COLOR;
	DIFFUSE_LIGHT += (0.1 + 0.76 * facing + 0.14 * through) * scatter * radiance / PI;
	float h = dot(axis, normalize(LIGHT + VIEW));
	float primary = exp(-54. * (h - 0.09) * (h - 0.09));
	float secondary = exp(-18. * (h + 0.19) * (h + 0.19));
	SPECULAR_LIGHT += (vec3(0.008) * primary + ALBEDO * 0.29 * secondary) * radiance * facing * depth_tint;
}
