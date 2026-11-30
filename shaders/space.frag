#version 300 es

precision highp float;

out vec4 outColor;

void main(void) {
    vec2 point = gl_PointCoord - vec2(0.5);
    float distanceFromCenter = length(point);
    if (distanceFromCenter > 0.5) discard;

    float brightness = 0.82 + 0.18 * (1.0 - distanceFromCenter * 2.0);
    outColor = vec4(vec3(0.91, 0.94, 1.0) * brightness, 1.0);
}
