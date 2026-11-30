#version 300 es

precision mediump float;

uniform sampler2D diffuseTexture;

uniform vec3 color;
uniform vec3 lightDirection;
uniform sampler2D fogTexture;
uniform vec4 fogBounds;

in vec2 uv;
in vec3 worldNormal;
in vec3 worldPosition;

out vec4 outColor;
void main(void) {
    vec2 fogUV = (worldPosition.xz - fogBounds.xy) / (fogBounds.zw - fogBounds.xy);
    if (any(lessThan(fogUV, vec2(0.0))) || any(greaterThanEqual(fogUV, vec2(1.0))) ||
        texture(fogTexture, fogUV).r < 0.5) discard;
    vec4 texel = texture(diffuseTexture, uv) * vec4(color, 1.0);
    float diffuse = max(dot(normalize(worldNormal), normalize(lightDirection)), 0.0);
    float lighting = 0.3 + 0.7 * diffuse;
    outColor = vec4(texel.rgb * lighting, texel.a);
}