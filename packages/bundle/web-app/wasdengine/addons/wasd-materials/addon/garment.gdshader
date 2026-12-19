// SPDX-License-Identifier: CC0-1.0
// Keep the clothing's UV layout, normal map, wear and dye. Filter the weave as it recedes.
shader_type spatial;
render_mode cull_disabled;

uniform sampler2D picture : source_color, filter_linear_mipmap_anisotropic;
uniform sampler2D grain : repeat_enable, filter_linear_mipmap;
uniform sampler2D relief : hint_normal, filter_linear_mipmap_anisotropic;
uniform sampler2D gloss : hint_roughness_g, filter_linear_mipmap;
uniform sampler2D shade : hint_default_white, filter_linear_mipmap;
uniform vec3 tint : source_color = vec3(1.0);
uniform float normal_scale = 0.0;
uniform float roughness = 0.78;
uniform vec4 rough_channel = vec4(0.0,1.0,0.0,0.0);
uniform vec4 ao_channel = vec4(1.0,0.0,0.0,0.0);
uniform bool mapped = false;
uniform bool leather = false;
uniform bool tailored = false;

void fragment() {
	vec3 dye = texture(picture, UV).rgb*tint;
	vec2 bump = (texture(relief, UV).rg*2.0-1.0)*normal_scale;
	vec4 nap = texture(grain, UV*64.0);
	vec4 yarn = texture(grain, UV*vec2(37.0,13.0));
	float rough = mapped ? dot(texture(gloss,UV),rough_channel) : roughness;
	float open = dot(texture(shade, UV),ao_channel);
	if (leather) {
		bump += (nap.rg-0.5)*0.31;
		dye *= 0.86+0.24*nap.b;
		rough = mix(rough,0.32+0.24*nap.b,0.6);
	} else {
		vec2 threads = UV*vec2(266.0,315.0);
		float visible = 1.0-smoothstep(0.18,0.69,length(fwidth(threads)));
		vec2 phase = TAU*(threads + 0.13*yarn.ba);
		float stitch = sin(phase.x+sin(phase.y)*1.74);
		float knit = stitch*0.59+cos(phase.y)*0.41;
		float lint = nap.b*0.58+yarn.a*0.42;
		bump += (nap.rg-0.5)*0.23 + vec2(knit,sin(phase.y))*visible*0.18;
		dye *= (0.74+lint*0.47)*(1.0+knit*visible*0.19);
		rough = mix(rough,0.73+lint*0.18,0.61);
		// A soft rim from fibres standing above the woven surface.
		RIM = 0.24;
		RIM_TINT = 0.76;
	}
	if (tailored) {
		// UV2 stores distances to cut lines and to open borders (collar, cuffs and hems).
		float line = min(UV2.x,UV2.y);
		float width = max(fwidth(line),0.0001);
		float crease = 1.0-smoothstep(0.0,0.0035+width,line);
		float border = 1.0-smoothstep(0.012,0.017+width,UV2.y);
		float piping = 1.0-smoothstep(0.0,0.002+width,abs(line-0.005));
		float thread = 0.5+0.5*sin((UV.x+UV.y)*1470.0);
		float detail = 1.0-smoothstep(0.003,0.012,width);
		dye *= (1.0-border*0.27)*(1.0+detail*(piping*thread*0.54-crease*0.51));
		open *= 1.0-0.46*crease*detail;
		// Reconstruct a perturbed surface normal directly from the stitched relief.
		float height = (0.0012*border+0.00054*piping-0.0012*crease)*detail;
		vec3 dx = dFdx(VERTEX);
		vec3 dy = dFdy(VERTEX);
		vec3 a = cross(dy,NORMAL);
		vec3 b = cross(NORMAL,dx);
		float det = dot(dx,a);
		vec3 bend = (a*dFdx(height)+b*dFdy(height))*sign(det)/max(abs(det),0.0000001);
		bump -= vec2(dot(bend,TANGENT),dot(bend,BINORMAL));
	}
	ALBEDO = dye;
	NORMAL_MAP = 0.5+0.5*normalize(vec3(bump,1.0));
	ROUGHNESS = clamp(rough,0.22,1.0);
	SPECULAR = leather ? 0.37 : 0.23;
	AO = open;
	AO_LIGHT_AFFECT = 0.31;
}
