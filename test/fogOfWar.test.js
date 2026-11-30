import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'

const context = {}
runInNewContext(readFileSync(new URL('../dist/gl-matrix-min.js', import.meta.url), 'utf8'), context)
globalThis.glMatrix = context.glMatrix

const { default: FogOfWar } = await import('../src/webgl/fogOfWar.js')
const { default: MovableModel } = await import('../src/webgl/model/game/movableModel.js')
const { default: BuildingModel } = await import('../src/webgl/model/game/buildingModel.js')
const { default: SpyModel } = await import('../src/webgl/model/game/spyModel.js')
const { default: ResourceModel } = await import('../src/webgl/model/game/resourceModel.js')
const { default: Uniform } = await import('../src/webgl/uniform.js')
const { default: installCommands } = await import('../src/webgl/commands.js')

function model(type, position, group = 'player', health = 100) {
    return Object.assign(Object.create(type.prototype), { position, group, health })
}

test('visibility follows living player units and buildings, not resources or enemies', () => {
    const fog = new FogOfWar([-50, -50, 50, 50], 'player', 400)
    const ship = model(MovableModel, [0, 0, 0])
    const base = model(BuildingModel, [25, 0, 0])
    const spy = model(SpyModel, [-25, 0, 0])
    const enemy = model(MovableModel, [0, 0, 30], 'enemy')
    const resource = model(ResourceModel, [0, 0, -30])
    fog.update([ship, base, spy, enemy, resource])
    assert.equal(fog.isVisible([11, 0, 0]), true)
    assert.equal(fog.isVisible([25, 0, 13]), true)
    assert.equal(fog.isVisible([-25, 0, 17]), true)
    assert.equal(fog.isVisible([0, 0, 30]), false)
    assert.equal(fog.isModelVisible(enemy), false)
    assert.equal(fog.isModelVisible(resource), false)

    ship.position = [0, 0, 30]
    base.health = 0
    fog.update([ship, base, spy, enemy, resource])
    assert.equal(fog.isModelVisible(enemy), true)
    assert.equal(fog.isVisible([25, 0, 0]), false)
    assert.equal(fog.isVisible([0, 0, -30]), false)
})

test('the raster is bounded and does not remember previously visible areas', () => {
    const fog = new FogOfWar([-50, -50, 50, 50], 'player', 400)
    const ship = model(MovableModel, [49, 0, 49])
    fog.update([ship])
    assert.equal(fog.isVisible([49, 0, 49]), true)
    assert.equal(fog.isVisible([50, 0, 49]), false)
    assert.equal(fog.isVisible([-50.01, 0, 49]), false)
    ship.position = [-40, 0, -40]
    fog.update([ship])
    assert.equal(fog.isVisible([49, 0, 49]), false)
    assert.equal(fog.isVisible([-40, 0, -40]), true)
})

test('fog and diffuse textures use distinct texture units', () => {
    class WebGLTexture {}
    const calls = []
    const gl = {
        TEXTURE0: 100, TEXTURE_2D: 200,
        getUniformLocation: (_, key) => key,
        activeTexture: (unit) => calls.push(['active', unit]),
        bindTexture: (_, texture) => calls.push(['bind', texture]),
        uniform1i: (location, unit) => calls.push(['uniform', location, unit]),
    }
    const fogTexture = new WebGLTexture()
    const diffuseTexture = new WebGLTexture()
    Uniform.set(gl, { program: {} }, { fogTexture, diffuseTexture })
    assert.deepEqual(calls, [
        ['active', 100], ['bind', fogTexture], ['uniform', 'fogTexture', 0],
        ['active', 101], ['bind', diffuseTexture], ['uniform', 'diffuseTexture', 1],
    ])
})

test('commands cannot pick hidden targets but can pick them after they become visible', () => {
    const fog = new FogOfWar([-50, -50, 50, 50], 'player', 400)
    const ship = model(MovableModel, [0, 0, 0])
    const enemy = model(MovableModel, [30, 0, 0], 'enemy')
    let command
    let candidates
    installCommands({
        canvas: { addEventListener: (_, handler) => { command = handler } },
        models: [ship, enemy],
        getSelectedModels: () => [],
        intersect: {
            models: [ship, enemy],
            get: (x, y, projection, view, models) => { candidates = models; return null },
        },
        projection: null,
        camera: { getViewMatrix: () => null },
        getCanvasPixel: () => [0, 0],
        playerGroup: 'player',
        isModelVisible: (candidate) => fog.isModelVisible(candidate),
    })
    fog.update([ship, enemy])
    command({ preventDefault() {} })
    assert.deepEqual(candidates, [ship])
    ship.position = [25, 0, 0]
    fog.update([ship, enemy])
    command({ preventDefault() {} })
    assert.deepEqual(candidates, [ship, enemy])
})
