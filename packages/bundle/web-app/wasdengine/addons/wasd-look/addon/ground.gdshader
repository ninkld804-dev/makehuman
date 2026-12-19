// SPDX-License-Identifier: CC0-1.0
shader_type spatial;
render_mode cull_disabled;
#include "res://addons/wasd_look/skylight.gdshaderinc"

uniform sampler2D granite : source_color, filter_linear_mipmap_anisotropic, repeat_enable;
uniform sampler2D strata : source_color, filter_linear_mipmap_anisotropic, repeat_enable;
uniform sampler2D granite_normal : hint_normal, filter_linear_mipmap_anisotropic, repeat_enable;
uniform sampler2D soil : source_color, filter_linear_mipmap_anisotropic, repeat_enable;
uniform sampler2D soil_normal : hint_normal, filter_linear_mipmap_anisotropic, repeat_enable;
uniform sampler2D gravel : source_color, filter_linear_mipmap_anisotropic, repeat_enable;
uniform sampler2D meadow : source_color, filter_linear_mipmap_anisotropic, repeat_enable;
uniform sampler2D granite_roughness : filter_linear_mipmap, repeat_enable;
uniform sampler2D soil_roughness : filter_linear_mipmap, repeat_enable;
uniform sampler2D shelter : hint_default_white, filter_linear_mipmap, repeat_disable;
uniform bool use_granite_roughness;
uniform bool use_soil_roughness;
uniform bool use_strata;
uniform bool use_granite;
uniform bool use_granite_normal;
uniform bool use_soil;
uniform bool use_soil_normal;
uniform bool use_gravel;
uniform bool use_meadow;
uniform float water_level = 0.0;
uniform float snow_line = 200.0;
uniform bool stone_only = false;
const uint WATER_LAYER = 1u << 19u;
varying vec3 world;
varying vec3 up;
varying vec2 local_xz;

void vertex() {
	world = (MODEL_MATRIX * vec4(VERTEX,1.0)).xyz;
	local_xz = VERTEX.xz;
	up = MODEL_NORMAL_MATRIX * NORMAL;
}

float hash(vec2 pos) {
	vec3 p = fract(pos.xyx * vec3(0.1137,0.1351,0.1513));
	p += dot(p,p.zyx + 33.3);
	return fract((p.x + p.y) * p.z);
}
float grain(vec2 p) {
	vec2 f = fract(p);
	f = f*f*(3.0-2.0*f);
	vec2 i = floor(p);
	return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),mix(hash(i+vec2(0,1)),hash(i+1.0),f.x),f.y);
}
vec3 planes(sampler2D tex, vec3 p, vec3 w) {
	return texture(tex,p.zy).rgb*w.x + texture(tex,p.xz).rgb*w.y + texture(tex,p.xy).rgb*w.z;
}

// Screen derivatives convert small variations in stone height to a world-space gradient.
vec3 relief_normal(vec3 n, vec3 dx, vec3 dy, float height) {
	vec3 r1 = cross(dy,n);
	vec3 r2 = cross(n,dx);
	float det = dot(dx,r1);
	vec3 gradient = (r1*dFdx(height)+r2*dFdy(height))*sign(det);
	return normalize(n-gradient/max(abs(det),0.000001));
}

void fragment() {
	vec3 n = normalize(up);
	vec3 dx_world = dFdx(world);
	vec3 dy_world = dFdy(world);
	vec3 face = normalize(cross(dx_world,dy_world));
	vec3 w = pow(mix(abs(n), abs(face), 0.56),vec3(3.0));
	w /= dot(w,vec3(1.0));
	float h = world.y - water_level;
	// WASD Water reserves layer 20. Its reflected eye is below water and excludes
	// that layer. Clip the lake floor and submerged rock without cropping the normal view.
	if (h < 0.0 && CAMERA_POSITION_WORLD.y < water_level && (CAMERA_VISIBLE_LAYERS & WATER_LAYER) == 0u) {
		discard;
	}
	vec2 loc = world.xz + world.y*0.48;
	float pattern = grain(loc*0.56)*0.60 + grain(loc*3.8)*0.26 + grain(loc*17.0)*0.14;
	float wet = 1.0 - smoothstep(0.0,0.31,h + (pattern-0.5)*0.14);
	float far_weight = smoothstep(18.0,130.0,length(VERTEX));
	vec3 p = world * 0.64;
	float occlusion = 1.0;
	float rough = mix(0.58,0.88,pattern);
	if (use_granite_roughness) { rough = dot(w,vec3(texture(granite_roughness,p.zy).r,texture(granite_roughness,p.xz).r,texture(granite_roughness,p.xy).r)); }
	vec3 mineral = vec3(0.41) * (0.50 + pattern);
	if(use_granite) {
		vec3 tex = planes(granite,p,w);
		vec3 broad = planes(granite,p*0.061,w);
		float gray = dot(tex,vec3(0.5,0.4,0.1));
		mineral = mix(tex,vec3(gray),0.82) * vec3(1.59,1.62,1.69) * (0.67 + broad*1.45);
	}
	float mottled = grain(loc*6.78 + vec2(grain(loc*11.34))) * 0.43 + pattern*0.57;
	if (use_strata) {
		vec3 detail = planes(strata,world*0.43,w);
		float bands = dot(detail,vec3(0.39,0.41,0.2));
		mineral *= mix(vec3(0.39,0.47,0.53),vec3(1.57,1.54,1.42),smoothstep(0.04,0.40,bands));
	}
	mineral *= mix(vec3(0.48,0.50,0.53),vec3(1.48,1.32,1.14),smoothstep(0.29,0.68,mottled));
	float streak = grain(loc*0.98 + grain(loc*5.84)*0.52) * 0.7 + pattern*0.3;
	mineral *= mix(vec3(0.40,0.42,0.46),vec3(1.46,1.44,1.36),smoothstep(0.24,0.74,streak));
	mineral = mix(mineral,vec3(0.135,0.14,0.057),smoothstep(0.63,0.78,pattern)*smoothstep(0.48,0.73,n.y)*0.83);
	vec3 bump = vec3(0.0);
	if(use_granite_normal) {
		vec2 dx = texture(granite_normal,p.zy).rg*2.0-1.0;
		vec2 dy = texture(granite_normal,p.xz).rg*2.0-1.0;
		vec2 dz = texture(granite_normal,p.xy).rg*2.0-1.0;
		bump = vec3(0.0,-dx.y,dx.x)*w.x + vec3(dy.x,0.0,-dy.y)*w.y + vec3(dz.x,-dz.y,0.0)*w.z;
	}
	if (stone_only) {
		// Tilted joints expose cool fresh granite. Fine grains and lichen break up the sunlit cap.
		vec2 fault = vec2(world.x*0.87 + world.z*0.62 - world.y*0.31,world.y + world.z*0.31 + world.x*0.17);
		fault += 0.065*vec2(grain(world.zy*3.4),grain(world.xy*4.7));
		float erosion = grain(fault*5.67)*0.095 + grain(fault*18.4)*0.027;
		float joint = abs(fract(fault.y*1.6+erosion*1.9+grain(fault*1.43)*0.54)-0.5);
		float fracture = abs(grain(fault*vec2(2.9,1.3)+erosion) - 0.45);
		float groove = (1.0-smoothstep(0.0,0.038,min(joint,fracture)))*smoothstep(0.21,0.57,pattern);
		float flake = grain(world.xy*51.0)*w.z + grain(world.zy*51.0)*w.x + grain(world.xz*51.0)*w.y;
		flake = flake*0.63 + grain((world.xy+world.z*0.66)*86.0)*0.37;
		float close = 1.0-smoothstep(7.0,29.0,length(VERTEX));
		float chips = mottled*0.72+flake*0.28;
		n = relief_normal(n,dx_world,dy_world,(chips*0.016 + erosion*0.033 - groove*0.008)*close);
		mineral *= mix(vec3(0.52,0.54,0.64),vec3(1.68,1.61,1.52),smoothstep(0.29,0.72,chips));
		mineral += vec3(0.22,0.21,0.18)*smoothstep(0.71,0.82,flake)*close;
		occlusion = 1.0-0.51*groove*close;
		mineral *= 1.0-0.41*groove*close;
		float moss = smoothstep(0.24,0.78,n.y)*smoothstep(0.48,0.624,mottled*0.28+pattern*0.41+grain(loc*2.88)*0.31);
		mineral = mix(mineral*vec3(1.35,1.37,1.46),vec3(0.159,0.157,0.048)*(0.51+0.91*flake),moss*0.74);
		rough = mix(rough,0.94,moss);
	}
	vec3 base = mineral;
	if(!stone_only) {
		vec2 uv = world.xz * 0.51;
		float shade = texture(shelter,local_xz/vec2(64.0,320.0)+0.5).r;
		shade = mix(1.0,shade,1.0-smoothstep(0.44,0.5,max(abs(local_xz.x)/64.0,abs(local_xz.y)/320.0)));
		occlusion = shade;
		float slope = 1.0-clamp(n.y,0.0,1.0);
		vec3 path = use_soil ? texture(soil,uv).rgb * vec3(1.15,1.06,0.91) : vec3(0.34,0.213,0.11);
		vec3 grass = use_meadow ? texture(meadow,uv).rgb * vec3(0.72,0.85,0.63) : vec3(0.092,0.16,0.042);
		vec3 stones = use_gravel ? texture(gravel,uv*1.9).rgb : vec3(0.28,0.24,0.21);
		float worn = smoothstep(0.23,0.77,COLOR.r + (pattern - 0.5)*0.96);
		float scatter = smoothstep(0.38,0.70,grain(loc*0.83)*0.55 + pattern*0.45);
		float grit = grain(loc*91.0)*0.29 + grain(loc*33.6)*0.38 + grain(loc*5.85)*0.33;
		path = mix(path,stones*0.91,0.11+scatter*0.61);
		path *= (0.47 + grit*0.99)*(0.72 + 0.46*grain(loc*1.29));
		path = mix(path,path*vec3(0.63,0.66,0.69),1.0-shade);
		vec3 earth = mix(grass,path,worn);
		earth = mix(stones,earth,smoothstep(0.18,0.83,h+pattern*0.45));
		earth *= 0.51 + COLOR.g*0.66 + pattern*0.32;
		float spine = grain(loc*0.052 + vec2(grain(loc*0.08))*0.3);
		earth = mix(earth,earth*vec3(0.21,0.32,0.38),far_weight);
		float alpine = smoothstep(0.14,0.87,h/max(snow_line,1.0));
		float rock = smoothstep(0.16,0.46,slope+alpine*0.39+(COLOR.g-0.5)*0.36);
		vec3 cliff = mix(vec3(0.126,0.138,0.157),vec3(0.38,0.348,0.307),spine);
		vec3 wall = use_strata ? planes(strata,p*0.074,w) : planes(granite,p*0.085,w);
		// Follow tilted bedding across slopes. Break the snow line on bare faces and
		// collect snow on ledges and in sheltered gullies.
		vec2 slab = vec2(world.x*0.82 + world.z*0.57 + h*0.21, h + world.z*0.21);
		float joint = grain(slab*vec2(0.18,0.057) + grain(slab*0.29)*0.52);
		float breakage = grain(slab*0.45) * 0.45 + grain(slab*0.81) * 0.19 + grain(slab*0.106) * 0.36;
		float rock_shade = smoothstep(0.29,0.69,breakage*0.48+joint*0.52);
		cliff *= mix(vec3(0.24,0.27,0.33),vec3(1.44,1.38,1.31),rock_shade);
		if(use_granite || use_strata) { cliff *= 0.53 + wall*1.85; }
		vec3 crag = mix(mineral,cliff,far_weight) * mix(vec3(0.43,0.49,0.56),vec3(1.02,0.94,0.87),COLOR.b);
		base = mix(earth,crag,rock);
		float deposit = h/max(snow_line,1.0) + (COLOR.g-0.5)*0.26 - slope*0.72;
		deposit += (breakage-0.5)*0.43 + (0.5-joint)*0.25;
		float snow = smoothstep(0.887,1.037,deposit);
		base = mix(base,vec3(0.84,0.9,0.98)*(0.75+0.36*breakage),snow);
		if (use_granite_normal) {
			vec2 relief = texture(granite_normal,slab*0.026).rg*2.0-1.0;
			bump = mix(bump,vec3(0.82*relief.x,-relief.y,0.57*relief.x)*2.65,far_weight*(1.0-snow*0.8));
		}
		vec2 dirt = use_soil_normal ? texture(soil_normal,uv).rg*2.0-1.0 : vec2(0.0);
		float dry = use_soil_roughness ? texture(soil_roughness,uv).r : mix(0.59,0.92,grit);
		rough = mix(dry,rough,rock);
		bump = mix(vec3(dirt.x,0.0,-dirt.y)*1.61,bump,rock);
		base *= mix(0.33,1.0,shade);
	}
	NORMAL = normalize((VIEW_MATRIX * vec4(n + (bump-n*dot(n,bump))*mix(0.97,0.36,far_weight),0.0)).xyz);
	ALBEDO = base * wasd_daylight(world) * mix(vec3(1.0),vec3(0.39,0.43,0.45),wet);
	ROUGHNESS = mix(rough,0.19,wet);
	AO = occlusion;
	SPECULAR = 0.29;
}
