// SPDX-License-Identifier: CC0-1.0
// Two-sided hair sheets write depth before flyaways. The original UVs follow the artist's comb.
shader_type spatial;
render_mode cull_disabled, alpha_to_coverage;
uniform sampler2D picture : source_color, filter_linear_mipmap_anisotropic;
uniform sampler2D grain : filter_linear_mipmap_anisotropic, repeat_enable;
uniform vec3 tint : source_color = vec3(1.);
uniform bool braided = false;
varying vec3 fiber;
varying float variation;
void fragment() {
	vec4 texel = texture(picture, UV);
	float lock = texture(grain, UV * vec2(3.5,0.4)).a;
	float thread = texture(grain, UV * vec2(35.,1.)).b;
	variation = mix(thread,lock,0.42);
	fiber = length(BINORMAL) > 0.001 ? normalize(BINORMAL) : vec3(0.,1.,0.);
	ALBEDO = texel.rgb * tint * (0.21 + 0.44*variation) * (braided ? 0.76 : 1.);
	ROUGHNESS = 0.62;
	SPECULAR = 0.19;
	ALPHA = texel.a * smoothstep(0.,0.42,COLOR.a + 0.21 - variation*0.20);
	ALPHA_SCISSOR_THRESHOLD = 0.24;
	ALPHA_ANTIALIASING_EDGE = 0.13;
	ALPHA_TEXTURE_COORDINATE = UV * vec2(textureSize(picture,0));
}
void light() {
	float diffuse = clamp(dot(NORMAL, LIGHT)*0.52 + 0.48, 0., 1.);
	DIFFUSE_LIGHT += (0.095 + 0.905*diffuse) * ATTENUATION * LIGHT_COLOR / PI;
	vec3 half_dir = normalize(LIGHT+VIEW);
	float angle = dot(fiber,half_dir) + (variation-0.5)*0.38;
	float lobe = exp(-27.*(angle+0.12)*(angle+0.12));
	float rim = exp(-83.*(angle-0.14)*(angle-0.14));
	vec3 sheen = (0.004 + ALBEDO*0.24)*lobe + vec3(0.003)*rim;
	SPECULAR_LIGHT += sheen * diffuse * (0.35+variation) * ATTENUATION * LIGHT_COLOR * (braided ? 0.52 : 1.);
}
