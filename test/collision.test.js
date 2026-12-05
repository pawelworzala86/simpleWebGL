import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'

const context = {}
runInNewContext(readFileSync(new URL('../dist/gl-matrix-min.js', import.meta.url), 'utf8'), context)
globalThis.glMatrix = context.glMatrix

const { copyCollisionGeometry, sweepModels } = await import('../src/webgl/collisionGeometry.js')
const { default: PathFinding } = await import('../src/webgl/pathFinding.js')
const { default: ModelGLTF } = await import('../src/webgl/model/modelGLTF.js')
const { default: ModelJSON } = await import('../src/webgl/model/modelJSON.js')
const { default: PanelModel } = await import('../src/webgl/model/panelModel.js')
const { default: MovableModel } = await import('../src/webgl/model/game/movableModel.js')
const { default: Gun } = await import('../src/webgl/model/guns/gun.js')
const { default: GLTFloader } = await import('../src/webgl/model/loaders/gltf.js')
const { getStaticObstacles } = await import('../src/webgl/collision.js')
const { default: http } = await import('../src/http.js')
const { default: Shader } = await import('../src/webgl/shader.js')
const { default: Texture } = await import('../src/webgl/texture.js')

function box(x, y, z) {
    return {
        position: [-x,-y,-z, x,-y,-z, x,y,-z, -x,y,-z, -x,-y,z, x,-y,z, x,y,z, -x,y,z],
        indices: [0,1,2, 0,2,3, 4,5,6, 4,6,7, 0,3,7, 0,7,4,
            1,2,6, 1,6,5, 0,1,5, 0,5,4, 3,2,6, 3,6,7],
    }
}

function model(geometry, position = [0, 0, 0]) {
    return {
        collisionGeometry: geometry,
        position,
        model: glMatrix.mat4.create(),
        scale: 1,
        collisionRadius: 2,
        bbox: { min: [-2, -2, -2], max: [2, 2, 2] },
    }
}

test('GLTF uses named collision geometry and falls back to model bounds', async () => {
    const load = GLTFloader.load
    const createShader = Shader.create
    const white = Texture.createWhiteTexture
    let gltf
    GLTFloader.load = async () => gltf
    Shader.create = async () => ({})
    Texture.createWhiteTexture = () => ({})
    const gl = {
        POINTS: 0, LINES: 1, LINE_LOOP: 2, LINE_STRIP: 3,
        TRIANGLES: 4, TRIANGLE_STRIP: 5, TRIANGLE_FAN: 6,
        createBuffer: () => ({}), bindBuffer() {}, bufferData() {},
    }
    const triangle = () => ({
        position: [0, 0, 0, 1, 0, 0, 0, 1, 0],
        indices: [0, 1, 2],
    })
    const createGltf = (collisionNodeName, collisionMeshName = 'visual-detail') => ({
        materials: [],
        meshes: [
            [{ name: 'visual-mesh', geometry: triangle(), mode: 4 }],
            [{ name: collisionMeshName, geometry: triangle(), mode: 4 }],
        ],
        nodes: [
            { name: 'visual', mesh: 0, translation: [10, 0, 0] },
            { name: collisionNodeName, mesh: 1, scale: [2, 2, 2] },
        ],
        scenes: [{ nodes: [0, 1] }],
        scene: 0,
    })

    try {
        gltf = createGltf('collision')
        const withCollisionNode = await ModelGLTF.create(gl, 'test')
        assert.deepEqual(withCollisionNode.collisionGeometry.position, [
            0, 0, 0, 2, 0, 0, 0, 2, 0,
        ])
        assert.equal(withCollisionNode.childrens[0].childrens.length, 1)
        assert.equal(withCollisionNode.childrens[1].childrens.length, 0)

        gltf = createGltf('hitbox-node', 'collision')
        const withNamedCollisionMesh = await ModelGLTF.create(gl, 'test')
        assert.deepEqual(withNamedCollisionMesh.collisionGeometry.position, [
            0, 0, 0, 2, 0, 0, 0, 2, 0,
        ])
        assert.equal(withNamedCollisionMesh.childrens[1].childrens.length, 0)

        gltf = createGltf('visual-detail')
        const withoutCollisionNode = await ModelGLTF.create(gl, 'test')
        assert.equal(withoutCollisionNode.collisionGeometry.position.length, 24)
        assert.ok(withoutCollisionNode.collisionGeometry.position.includes(11))
    } finally {
        GLTFloader.load = load
        Shader.create = createShader
        Texture.createWhiteTexture = white
    }
})

test('GLTF loader preserves mesh names for named attachments', async () => {
    const get = http.get
    http.get = async (_url, type) => type === 'json'
        ? {
            bufferViews: [],
            meshes: [{ name: 'gun.001', primitives: [{ attributes: {} }] }],
            materials: [],
        }
        : new ArrayBuffer(0)

    try {
        const gltf = await GLTFloader.load({}, 'test/scene.gltf')
        assert.equal(gltf.meshes[0][0].name, 'gun.001')
    } finally {
        http.get = get
    }
})

test('movable models attach guns only when a gun-named node or mesh exists', async () => {
    const load = GLTFloader.load
    const createShader = Shader.create
    const white = Texture.createWhiteTexture
    const gl = {
        POINTS: 0, LINES: 1, LINE_LOOP: 2, LINE_STRIP: 3,
        TRIANGLES: 4, TRIANGLE_STRIP: 5, TRIANGLE_FAN: 6,
        createBuffer: () => ({}), bindBuffer() {}, bufferData() {},
    }
    const triangle = () => ({
        position: [0, 0, 0, 1, 0, 0, 0, 1, 0],
        indices: [0, 1, 2],
    })
    const fixtures = {
        withoutGun: {
            materials: [],
            meshes: [[{ geometry: triangle(), mode: 4 }]],
            nodes: [{ name: 'hull', mesh: 0 }],
            scenes: [{ nodes: [0] }],
            scene: 0,
        },
        nodeGun: {
            materials: [],
            meshes: [[{ geometry: triangle(), mode: 4 }]],
            nodes: [{ name: 'hull', mesh: 0 }, { name: 'gun.001' }],
            scenes: [{ nodes: [0, 1] }],
            scene: 0,
        },
        meshGun: {
            materials: [],
            meshes: [[{ name: 'gun.002', geometry: triangle(), mode: 4 }]],
            nodes: [{ name: 'hull', mesh: 0 }],
            scenes: [{ nodes: [0] }],
            scene: 0,
        },
    }
    class TestMovableModel extends MovableModel {}

    GLTFloader.load = async (_gl, name) => fixtures[name.split('/')[0]]
    Shader.create = async () => ({})
    Texture.createWhiteTexture = () => ({})

    try {
        const withoutGun = await TestMovableModel.create(gl, 'withoutGun', 1)
        const nodeGun = await TestMovableModel.create(gl, 'nodeGun', 1)
        const meshGun = await TestMovableModel.create(gl, 'meshGun', 1)
        const configured = await TestMovableModel.create(gl, {
            modelName: 'withoutGun',
            modelScale: 0.5,
            gather: true,
        })
        const configuredGun = await TestMovableModel.create(gl, {
            modelName: 'nodeGun',
            timeBetweenShots: 300,
            shotPower: 40,
            flightSpeed: 20,
        })
        assert.equal(withoutGun.gun, null)
        assert.ok(nodeGun.gun instanceof Gun)
        assert.ok(meshGun.gun instanceof Gun)
        assert.equal(meshGun.gun.getMuzzlePositions().length, 1)
        assert.equal(configured.scale, 0.5)
        assert.equal(configured.defines.gather, true)
        assert.equal(configuredGun.gun.timeBetweenShots, 300)
        assert.equal(configuredGun.gun.shotPower, 40)
        assert.equal(configuredGun.gun.flightSpeed, 20)
    } finally {
        GLTFloader.load = load
        Shader.create = createShader
        Texture.createWhiteTexture = white
    }
})

test('collision geometry copies triangles and bakes nested transforms', () => {
    const geometry = box(1, 1, 1)
    const transform = glMatrix.mat4.create()
    glMatrix.mat4.fromTranslation(transform, [3, 0, 0])
    const copied = copyCollisionGeometry({
        childrens: [{ model: transform, childrens: [{ geometry, type: 4 }] }],
    })
    assert.equal(copied.position[0], 2)
    geometry.position[0] = 100
    geometry.indices[0] = 7
    assert.equal(copied.position[0], 2)
    assert.equal(copied.indices[0], 0)
})

test('all bundled model loaders initialize independent collision geometry', async () => {
    const get = http.get
    const createShader = Shader.create
    const white = Texture.createWhiteTexture
    const loadTexture = Texture.load
    http.get = async (url, type) => {
        const data = readFileSync(new URL(`..${url}`, import.meta.url))
        return type === 'json' ? JSON.parse(data) : data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength)
    }
    Shader.create = async () => ({})
    Texture.createWhiteTexture = () => ({})
    Texture.load = () => ({})
    const gl = {
        POINTS: 0, LINES: 1, LINE_LOOP: 2, LINE_STRIP: 3,
        TRIANGLES: 4, TRIANGLE_STRIP: 5, TRIANGLE_FAN: 6,
        createBuffer: () => ({}), bindBuffer() {}, bufferData() {},
    }
    try {
        const loadedModels = {}
        for (const name of ['base', 'battle', 'box', 'meteors', 'ship', 'spy']) {
            const loaded = await ModelGLTF.create(gl, name)
            assert.ok(loaded.collisionGeometry.position.length > 0, name)
            assert.ok(loaded.collisionGeometry.indices.length > 0, name)
            loadedModels[name] = loaded
        }
        loadedModels.ship.scale = 0.15
        loadedModels.meteors.scale = 0.35
        assert.ok(sweepModels(loadedModels.ship, [-10, 0, 0], [10, 0, 0],
            loadedModels.meteors, [0, 0, 0]))
        const json = await ModelJSON.create(gl, 'box')
        assert.notEqual(json.collisionGeometry.position, json.geometry.position)
        assert.equal(json.collisionGeometry.position.length, 24)
        assert.equal(json.collisionGeometry.indices.length, 36)
        const panel = await PanelModel.create(gl, [-1, -1, 1, 1])
        assert.notEqual(panel.collisionGeometry.position, panel.geometry.position)
        assert.equal(panel.collisionGeometry.position.length, 24)
        assert.equal(panel.collisionGeometry.indices.length, 36)
    } finally {
        http.get = get
        Shader.create = createShader
        Texture.createWhiteTexture = white
        Texture.load = loadTexture
    }
})

test('swept meshes permit narrow gaps and detect fast impacts', () => {
    const ship = model(box(0.2, 0.2, 0.2), [-3, 0, 0])
    const upper = model(box(1, 1, 0.3), [0, 0, 0.6])
    const lower = model(box(1, 1, 0.3), [0, 0, -0.6])
    assert.equal(sweepModels(ship, ship.position, [3, 0, 0], upper), null)
    assert.equal(sweepModels(ship, ship.position, [3, 0, 0], lower), null)
    const hit = sweepModels(ship, ship.position, [3, 0, 0.2], upper)
    assert.ok(hit && hit.time > 0 && hit.time < 1)
    const moving = model(box(0.2, 0.2, 0.2), [0, 0, -3])
    assert.ok(sweepModels(ship, ship.position, [3, 0, 0], moving, moving.position, [0, 0, 3]))
})

test('mesh collision respects rotation, scale, height and replacement geometry', () => {
    const ship = model(box(0.15, 0.15, 0.15), [-3, 0, 0.8])
    const obstacle = model(box(1.5, 0.4, 0.2))
    assert.equal(sweepModels(ship, ship.position, [3, 0, 0.8], obstacle), null)
    glMatrix.mat4.fromYRotation(obstacle.model, Math.PI / 2)
    assert.ok(sweepModels(ship, ship.position, [3, 0, 0.8], obstacle))
    obstacle.scale = 0.25
    assert.equal(sweepModels(ship, ship.position, [3, 0, 0.8], obstacle), null)
    obstacle.collisionGeometry = box(4, 4, 4)
    assert.ok(sweepModels(ship, ship.position, [3, 0, 0.8], obstacle))
    ship.position[1] = 3
    assert.equal(sweepModels(ship, ship.position, [3, 3, 0.8], obstacle), null)
})

test('stationary containment and pathfinding through a gap use collision geometry', () => {
    const ship = model(box(0.2, 0.2, 0.2), [-3, 0, 0])
    const enclosing = model(box(1, 1, 1))
    assert.ok(sweepModels(ship, [0, 0, 0], [0, 0, 0], enclosing))
    assert.equal(sweepModels(ship, [0, 0, 0], [3, 0, 0], enclosing), null)
    const upper = model(box(1, 1, 0.3), [0, 0, 0.6])
    const lower = model(box(1, 1, 0.3), [0, 0, -0.6])
    const path = new PathFinding().findPath(ship.position, [3, 0, 0], [upper, lower], ship)
    assert.deepEqual(path, [[3, 0]])
})

test('touching surfaces block inward motion but not separation', () => {
    const ship = model(box(0.25, 0.25, 0.25), [-1.25, 0, 0])
    const obstacle = model(box(1, 1, 1))
    assert.ok(sweepModels(ship, ship.position, [-1, 0, 0], obstacle))
    assert.equal(sweepModels(ship, ship.position, [-2, 0, 0], obstacle), null)
})

test('open meshes do not create an artificial solid behind a triangle', () => {
    const ship = model(box(0.1, 0.1, 0.1), [-0.5, 0, 0])
    const wall = model({
        position: [0, -2, -2, 0, 2, -2, 0, 0, 2],
        indices: [0, 1, 2],
    })

    assert.equal(sweepModels(ship, ship.position, ship.position, wall), null)
    assert.ok(sweepModels(ship, ship.position, [0.5, 0, 0], wall))
})

test('ordinary loaded models with collision geometry are static obstacles', () => {
    const obstacle = Object.create(ModelGLTF.prototype)
    obstacle.collisionGeometry = box(1, 1, 1)
    const mover = Object.create(MovableModel.prototype)
    mover.collisionGeometry = box(0.1, 0.1, 0.1)
    assert.deepEqual(getStaticObstacles([obstacle, mover, {}]), [obstacle])
})
