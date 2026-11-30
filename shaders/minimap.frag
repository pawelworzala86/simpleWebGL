#version 300 es
precision mediump float;
in vec3 markerColor;
out vec4 outColor;

void main(void) {
    if (length(gl_PointCoord - vec2(0.5)) > 0.5) discard;
    outColor = vec4(markerColor, 1.0);
}
