import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'

const context = {}
runInNewContext(readFileSync(new URL('../dist/gl-matrix-min.js', import.meta.url), 'utf8'), context)
globalThis.glMatrix = context.glMatrix

const { default: Minimap } = await import('../src/webgl/minimap.js')
const { default: Camera } = await import('../src/webgl/camera.js')

test('minimap viewport is anchored to the bottom-left corner', () => {
    const minimap = Object.create(Minimap.prototype)
    minimap.canvas = { width: 400, height: 300 }

    assert.deepEqual(minimap.getViewport(), { left: 8, bottom: 8, size: 90 })
})

test('clicking the minimap moves the RTS camera to that world position', () => {
    const minimap = Object.create(Minimap.prototype)
    minimap.canvas = { width: 400, height: 300 }
    minimap.bounds = [-20, -10, 20, 10]
    minimap.camera = new Camera([0, 10, 10], [0, 0, 0], 'RTS')

    const { left, bottom, size } = minimap.getViewport()
    assert.equal(minimap.moveCameraTo(left + size / 2, bottom + size / 2), true)
    assert.ok(Math.abs(minimap.camera.target[0]) < 1e-6)
    assert.ok(Math.abs(minimap.camera.target[2]) < 1e-6)

    assert.equal(minimap.moveCameraTo(left + size - 3, bottom + size - 3), true)
    assert.ok(minimap.camera.target[0] > 0)
    assert.ok(minimap.camera.target[2] < 0)
    assert.ok(Math.abs(
        Math.hypot(
            minimap.camera.position[0] - minimap.camera.target[0],
            minimap.camera.position[1] - minimap.camera.target[1],
            minimap.camera.position[2] - minimap.camera.target[2]
        ) - minimap.camera.distance
    ) < 1e-5)
})

test('clicks outside the minimap do not move the camera', () => {
    const minimap = Object.create(Minimap.prototype)
    minimap.canvas = { width: 400, height: 300 }
    minimap.bounds = [-20, -10, 20, 10]
    minimap.camera = new Camera([0, 10, 10], [0, 0, 0], 'RTS')
    const target = [...minimap.camera.target]
    const { left, bottom, size } = minimap.getViewport()

    assert.equal(minimap.moveCameraTo(left + size, bottom + size / 2), false)
    assert.deepEqual([...minimap.camera.target], target)
})
