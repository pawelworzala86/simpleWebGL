#version 300 es

layout(location = 0) in vec3 position;
in vec2 texcoord_0;
in vec3 normal;

uniform mat4 projection;
uniform mat4 camera;
uniform mat4 model;

out vec2 uv;
out vec3 worldNormal;
out vec3 worldPosition;

void main(void) {
    vec4 world = model * vec4(position, 1.0);
    gl_Position = projection * camera * world;
    worldPosition = world.xyz;
    uv = texcoord_0;
    worldNormal = transpose(inverse(mat3(model))) * normal;
}