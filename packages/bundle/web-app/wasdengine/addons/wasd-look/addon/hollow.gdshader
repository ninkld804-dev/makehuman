// SPDX-License-Identifier: CC0-1.0
// A shallow bank of stratified mist. Fade all six faces of the volume and leave
// the first stretch of ground clear so the camera can move through the basin.
shader_type fog;
uniform sampler2D turbulence : repeat_enable, filter_linear;
uniform float extinction = 0.001;
uniform float clear_radius = 35.0;

void fog() {
	vec3 p = UVW * 2.0 - 1.0;
	vec2 xy = WORLD_POSITION.xz / max(clear_radius, 1.0);
	float field = textureLod(turbulence,xy*0.11,0.0).r;
	float eddy = textureLod(turbulence,xy.yx*0.29,0.0).r;
	float depth = clamp(0.52 - p.y + (field-0.5)*0.72,0.0,1.0);
	float edge = 1.0 - smoothstep(0.75,1.0,max(max(abs(p.x),abs(p.z)),abs(p.y)));
	float near_fade = smoothstep(0.72,2.7,length(p.xz * SIZE.xz * 0.5) / max(clear_radius, 1.0));
	DENSITY = extinction * depth * edge * near_fade * (0.20+1.12*field+0.28*eddy);
	ALBEDO = vec3(0.77,0.86,0.98);
	EMISSION = vec3(0.057,0.082,0.111);
}
