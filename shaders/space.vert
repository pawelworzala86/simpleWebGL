#version 300 es

layout(location = 0) in vec3 position;
layout(location = 1) in float pointSize;

uniform mat4 projection;
uniform mat4 camera;

void main(void) {
    gl_Position = projection * camera * vec4(position, 1.0);
    gl_PointSize = pointSize;
}
