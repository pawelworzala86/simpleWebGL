import Shader from './shader.js'

const STAR_COUNT = 2200

function createStars(gl) {
    let seed = 0x5eed1234
    const random = () => {
        seed = (Math.imul(1664525, seed) + 1013904223) >>> 0
        return seed / 0x100000000
    }
    const maxPointSize = gl.getParameter(gl.ALIASED_POINT_SIZE_RANGE)[1]
    const stars = new Float32Array(STAR_COUNT * 4)

    for (let index = 0; index < STAR_COUNT; index++) {
        const offset = index * 4
        const vertical = random() * 2 - 1
        const angle = random() * Math.PI * 2
        const horizontal = Math.sqrt(1 - vertical * vertical)
        const distance = 72 + random() * 8
        stars[offset] = Math.cos(angle) * horizontal * distance
        stars[offset + 1] = vertical * distance
        stars[offset + 2] = Math.sin(angle) * horizontal * distance
        stars[offset + 3] = Math.min(1 + random() * 3, maxPointSize)
    }

    return stars
}

export default class SpaceBackground {
    static async create(gl) {
        const background = new SpaceBackground(gl)
        background.shader = await Shader.create(gl, 'space')
        background.vertexArray = gl.createVertexArray()
        background.vertexBuffer = gl.createBuffer()
        if (!background.vertexArray || !background.vertexBuffer) {
            throw new Error('Unable to create the space background buffers.')
        }

        gl.bindVertexArray(background.vertexArray)
        gl.bindBuffer(gl.ARRAY_BUFFER, background.vertexBuffer)
        gl.bufferData(gl.ARRAY_BUFFER, createStars(gl), gl.STATIC_DRAW)
        gl.enableVertexAttribArray(0)
        gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 16, 0)
        gl.enableVertexAttribArray(1)
        gl.vertexAttribPointer(1, 1, gl.FLOAT, false, 16, 12)
        gl.bindVertexArray(null)

        background.uniforms = {
            projection: gl.getUniformLocation(background.shader.program, 'projection'),
            camera: gl.getUniformLocation(background.shader.program, 'camera'),
        }
        return background
    }

    constructor(gl) {
        this.gl = gl
        this.shader = null
        this.vertexArray = null
        this.vertexBuffer = null
        this.uniforms = null
    }

    render(projection, viewMatrix) {
        const { gl } = this
        const backgroundView = new Float32Array(viewMatrix)
        backgroundView[12] *= 0.015
        backgroundView[13] *= 0.015
        backgroundView[14] *= 0.015

        gl.disable(gl.DEPTH_TEST)
        gl.depthMask(false)
        gl.useProgram(this.shader.program)
        gl.uniformMatrix4fv(this.uniforms.projection, false, projection)
        gl.uniformMatrix4fv(this.uniforms.camera, false, backgroundView)
        gl.bindVertexArray(this.vertexArray)
        gl.drawArrays(gl.POINTS, 0, STAR_COUNT)
        gl.bindVertexArray(null)
        gl.depthMask(true)
        gl.enable(gl.DEPTH_TEST)
    }
}
