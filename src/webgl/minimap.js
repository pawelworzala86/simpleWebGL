import RenderBuffer from './renderBuffer.js'
import Shader from './shader.js'
import MovableModel from './model/game/movableModel.js'
import BuildingModel from './model/game/buildingModel.js'
import ResourceModel from './model/game/resourceModel.js'

const { mat4 } = glMatrix

export default class Minimap {
    static async create(gl, canvas, bounds, playerGroup, camera) {
        const map = new Minimap(gl, canvas, bounds, playerGroup, camera)
        map.shader = await Shader.create(gl, 'minimap')
        return map
    }

    constructor(gl, canvas, bounds, playerGroup, camera) {
        this.gl = gl
        this.canvas = canvas
        this.bounds = bounds
        this.playerGroup = playerGroup
        this.camera = camera
        this.buffer = new RenderBuffer(gl, 256, 256)
        this.markerBuffer = gl.createBuffer()
        this.markerVao = gl.createVertexArray()
        gl.bindVertexArray(this.markerVao)
        gl.bindBuffer(gl.ARRAY_BUFFER, this.markerBuffer)
        gl.enableVertexAttribArray(0)
        gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 20, 0)
        gl.enableVertexAttribArray(1)
        gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 20, 8)
        gl.bindVertexArray(null)

        const [minX, minZ, maxX, maxZ] = bounds
        const centerX = (minX + maxX) / 2
        const centerZ = (minZ + maxZ) / 2
        this.projection = mat4.create()
        mat4.ortho(this.projection, -(maxX - minX) / 2, (maxX - minX) / 2,
            -(maxZ - minZ) / 2, (maxZ - minZ) / 2, 1, 300)
        this.view = mat4.create()
        mat4.lookAt(this.view, [centerX, 150, centerZ], [centerX, 0, centerZ], [0, 0, -1])

        for (const type of ['mousedown', 'click', 'contextmenu']) {
            canvas.addEventListener(type, (event) => {
                const rect = canvas.getBoundingClientRect()
                const x = (event.clientX - rect.left) * canvas.width / rect.width
                const y = canvas.height - (event.clientY - rect.top) * canvas.height / rect.height
                const { left, bottom, size } = this.getViewport()
                if (x >= left && x < left + size && y >= bottom && y < bottom + size) {
                    if (type === 'click' && event.button === 0) {
                        this.moveCameraTo(x, y)
                    }
                    event.preventDefault()
                    event.stopImmediatePropagation()
                }
            }, true)
        }
    }

    getViewport() {
        const size = Math.floor(Math.min(200, this.canvas.width * 0.24, this.canvas.height * 0.3))
        const top = Math.min(110, Math.max(0, this.canvas.height - size))
        return { left: this.canvas.width - size - 8, bottom: this.canvas.height - top - size, size }
    }

    getWorldPosition(x, y) {
        const { left, bottom, size } = this.getViewport()
        if (size <= 4 || x < left || x >= left + size ||
            y < bottom || y >= bottom + size) return null

        const mapSize = size - 4
        const mapX = Math.max(0, Math.min(1, (x - left - 2) / mapSize))
        const mapZ = 1 - Math.max(0, Math.min(1, (y - bottom - 2) / mapSize))
        const [minX, minZ, maxX, maxZ] = this.bounds
        return [
            minX + mapX * (maxX - minX),
            minZ + mapZ * (maxZ - minZ),
        ]
    }

    moveCameraTo(x, y) {
        const position = this.getWorldPosition(x, y)
        if (!position) return false

        if (this.camera.mode !== 'RTS') this.camera.mode = 'RTS'
        this.camera.target[0] = position[0]
        this.camera.target[2] = position[1]
        this.camera.updatePositionFromTarget()
        return true
    }

    drawMarkers(models, fog) {
        const { gl, bounds } = this
        const [minX, minZ, maxX, maxZ] = bounds
        const vertices = []
        for (const model of models) {
            if (!(model instanceof MovableModel || model instanceof BuildingModel ||
                model instanceof ResourceModel) || !fog.isModelVisible(model)) continue
            const x = (model.position[0] - minX) / (maxX - minX)
            const z = (model.position[2] - minZ) / (maxZ - minZ)
            if (x < 0 || x >= 1 || z < 0 || z >= 1) continue
            const color = model instanceof ResourceModel ? [1, 0.75, 0.25]
                : model.group === this.playerGroup ? [0.35, 1, 0.8] : [1, 0.35, 0.3]
            vertices.push(x * 2 - 1, 1 - z * 2, ...color)
        }
        gl.disable(gl.DEPTH_TEST)
        gl.useProgram(this.shader.program)
        gl.bindVertexArray(this.markerVao)
        gl.bindBuffer(gl.ARRAY_BUFFER, this.markerBuffer)
        gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(vertices), gl.DYNAMIC_DRAW)
        gl.drawArrays(gl.POINTS, 0, vertices.length / 5)
        gl.bindVertexArray(null)
    }

    present(panelModel, frame) {
        const { gl } = this
        const { left, bottom, size } = this.getViewport()
        if (size < 4) return
        gl.enable(gl.SCISSOR_TEST)
        gl.scissor(left, bottom, size, size)
        gl.clearColor(0.35, 0.8, 0.85, 1)
        gl.clear(gl.COLOR_BUFFER_BIT)
        gl.disable(gl.SCISSOR_TEST)
        gl.viewport(left + 2, bottom + 2, size - 4, size - 4)
        gl.disable(gl.DEPTH_TEST)
        panelModel.render({ tex: this.buffer.tex, frame })
    }
}
