import DefaultMaterial from './material/defaultMaterial.js'
import Mesh from './mesh.js'
import PanelModel from './model/panelModel.js'
import Terrain from './model/terrain.js'
import MovableModel from './model/game/movableModel.js'
import ResourceModel from './model/game/resourceModel.js'
import BuildingModel from './model/game/buildingModel.js'
import CenterModel from './model/game/centerModel.js'
import Geometry from './geometry.js'
import RenderBuffer from './renderBuffer.js'
import Camera from './camera.js'
import Intersect from './intersect.js'
import Controls from './controls.js'
import PathFinding from './pathFinding.js'
import createSelection from './selection.js'
import installCommands from './commands.js'
import updateMovements from './movement.js'
import BotAI from './botAI.js'
import Player from './player.js'
import Model from './model/model.js'
import { getStaticObstacles, firstModelHit } from './collision.js'
import { refundResources, trySpendResources } from './resources.js'
import {
    createProjectile,
    hasLineOfSight,
    updateProjectiles,
} from './projectiles.js'
import FogOfWar from './fogOfWar.js'
import Minimap from './minimap.js'
import SpaceBackground from './spaceBackground.js'
import { getUnitTypes, getResourceTypes } from './game/settings.js'
import createGameGui from './gui.js'

const { mat4 } = glMatrix
const AI_REFRESH = 200
const PATH_FINDING_REFRESH = 200

export function createStartingLayout(bounds, playerCount, random = Math.random) {
    const [minX, minZ, maxX, maxZ] = bounds
    const baseMargin = 18
    const baseSeparation = 80
    const resourceSeparation = 8
    const bases = []
    const resources = []

    function findPosition(createCandidate, isValid) {
        for (let attempt = 0; attempt < 1000; attempt++) {
            const position = createCandidate()
            if (isValid(position)) return position
        }
        throw new Error('Cannot find a valid starting position on the map.')
    }

    const distance = (first, second) =>
        Math.hypot(first[0] - second[0], first[2] - second[2])
    const randomPosition = (margin) => [
        minX + margin + random() * (maxX - minX - 2 * margin),
        0,
        minZ + margin + random() * (maxZ - minZ - 2 * margin),
    ]

    if (!Number.isInteger(playerCount) || playerCount < 1 ||
        !bounds.every(Number.isFinite) ||
        maxX - minX <= 2 * baseMargin || maxZ - minZ <= 2 * baseMargin) {
        throw new RangeError('Invalid map bounds or player count for starting positions.')
    }

    for (let index = 0; index < playerCount; index++) {
        bases.push(findPosition(
            () => randomPosition(baseMargin),
            (position) => bases.every((base) =>
                distance(position, base) >= baseSeparation
            )
        ))
    }

    const validResource = (position) =>
        position[0] >= minX + resourceSeparation &&
        position[0] <= maxX - resourceSeparation &&
        position[2] >= minZ + resourceSeparation &&
        position[2] <= maxZ - resourceSeparation &&
        bases.every((base) => distance(position, base) >= resourceSeparation) &&
        resources.every((resource) => distance(position, resource) >= resourceSeparation)

    for (const base of bases) {
        resources.push(findPosition(() => {
            const angle = random() * Math.PI * 2
            const radius = 9 + random() * 2
            return [
                base[0] + Math.cos(angle) * radius,
                0,
                base[2] + Math.sin(angle) * radius,
            ]
        }, validResource))
    }
    for (let index = 0; index < 16; index++) {
        resources.push(findPosition(
            () => randomPosition(resourceSeparation),
            validResource
        ))
    }

    return { bases, resources }
}

class Engine {
    constructor() {
        this.activeBuilding = null
        this.onBuildingChange = null
        const canvas = document.createElement('canvas')
        canvas.width = window.innerWidth * 0.95
        canvas.height = window.innerHeight * 0.95
        document.body.appendChild(canvas)
        const gl = canvas.getContext('webgl2')
        this.canvas = canvas
        this.gl = gl
        if (!this.gl) {
            console.error('WebGL2 not supported')
            return
        }
        this.models = []
        this.modelsToSelect = []
        this.botModels = []
        this.botAIs = []
        this.botAIsByGroup = new Map()
        this.constModels = []
        this.cameras = []
        this.settings = {
            activeBuilding: null,
            productionMessage: '',
        }
    }

    async addModel(modelOrPromise, options = {}) {
        const {
            selectable = false,
            constant = false,
            chargeResources = true,
            position,
            ...modelOptions
        } = options
        const isModelFactory = typeof modelOrPromise === 'function' &&
            typeof modelOrPromise.create === 'function'
        const requestedGroup = modelOptions.group ||
            (isModelFactory ? null : modelOrPromise?.group)
        let botAI = null

        if (typeof requestedGroup === 'string' &&
            requestedGroup !== this.player?.name) {
            botAI = this.botAIsByGroup.get(requestedGroup)
            if (!botAI) {
                botAI = new BotAI(requestedGroup, [], this.player?.name)
                this.botAIsByGroup.set(requestedGroup, botAI)
                this.botAIs.push(botAI)
            }
        }

        const getOwner = (group) => {
            if (group === this.player?.name) return this.player
            if (typeof group !== 'string') return null

            let owner = this.botAIsByGroup.get(group)
            if (!owner) {
                owner = new BotAI(group, [], this.player?.name)
                this.botAIsByGroup.set(group, owner)
                this.botAIs.push(owner)
            }
            return owner
        }
        let model = null
        let chargedOwner = null
        let chargedCost = null

        try {
            const cost = chargeResources
                ? modelOptions.defines?.buildCost ||
                    null
                : null
            if (cost) {
                chargedOwner = getOwner(requestedGroup)
                if (!chargedOwner) {
                    throw new Error(`No resource storage found for group "${requestedGroup}".`)
                }
                if (!trySpendResources(chargedOwner.resources.storage, cost)) {
                    if (chargedOwner === this.player) {
                        const missing = Object.entries(cost)
                            .filter(([resource, amount]) =>
                                chargedOwner.resources.storage[resource] < amount
                            )
                            .map(([resource, amount]) =>
                                `${amount} ${resource === 'steel' ? 'stali' : 'wodoru'}`
                            )
                        this.settings.productionMessage =
                            `Brak surowców: ${missing.join(', ')}.`
                    }
                    return null
                }
                chargedCost = cost
            }

            model = isModelFactory
                ? modelOptions.defines === undefined
                    ? await modelOrPromise.create(this.gl)
                    : await modelOrPromise.create(this.gl, modelOptions.defines)
                : await modelOrPromise

            if (!(model instanceof Model)) {
                throw new TypeError('addModel expects a Model instance or model class.')
            }

            Object.assign(model, modelOptions)
            if (typeof position === 'function') {
                model.position = position(model)
            } else if (position !== undefined) {
                model.position = position
            }

            const modelBuildCost = model.defines?.buildCost
            if (!chargedCost && chargeResources && modelBuildCost) {
                chargedOwner = getOwner(model.group)
                chargedCost = modelBuildCost
                if (!chargedOwner) {
                    throw new Error(`No resource storage found for group "${model.group}".`)
                }
                if (!trySpendResources(chargedOwner.resources.storage, chargedCost)) {
                    if (chargedOwner === this.player) {
                        this.settings.productionMessage = 'Brak surowców do budowy jednostki.'
                    }
                    return null
                }
            }

            this.models.push(model)
            if (selectable) this.modelsToSelect.push(model)
            if (constant) this.constModels.push(model)

            if (typeof model.group === 'string' && model.group !== this.player?.name) {
                if (!botAI || botAI.group !== model.group) {
                    botAI = this.botAIsByGroup.get(model.group)
                }
                if (!botAI) {
                    botAI = new BotAI(model.group, [], this.player?.name)
                    this.botAIsByGroup.set(model.group, botAI)
                    this.botAIs.push(botAI)
                }
                this.botModels.push(model)
                botAI.addEntity(model)
            }

            if (this.intersect &&
                (selectable || constant || this.botModels.includes(model))) {
                this.intersect.addModel(model)
            }

            return model
        } catch (error) {
            if (model && this.models.includes(model)) {
                for (const collection of [
                    this.models,
                    this.modelsToSelect,
                    this.botModels,
                    this.constModels,
                ]) {
                    const index = collection.indexOf(model)
                    if (index !== -1) collection.splice(index, 1)
                }
                if (this.intersect) {
                    const intersectIndex = this.intersect.models.indexOf(model)
                    if (intersectIndex !== -1) {
                        this.intersect.models.splice(intersectIndex, 1)
                    }
                }
                botAI?.removeEntity(model)
            }
            if (chargedOwner && chargedCost) {
                refundResources(chargedOwner.resources.storage, chargedCost)
            }
            throw error
        }
    }

    setBuilding(building) {
        if (building !== null && !(building instanceof BuildingModel)) {
            throw new TypeError('Active building must be a BuildingModel or null.')
        }
        const onBuildingChange = this.onBuildingChange
        if (onBuildingChange !== null && typeof onBuildingChange !== 'function') {
            throw new TypeError('onBuildingChange must be a function or null.')
        }
        const previousBuilding = this.activeBuilding
        this.settings.activeBuilding = building
        this.activeBuilding = building
        if (previousBuilding !== building && onBuildingChange !== null) {
            onBuildingChange(building, previousBuilding)
        }
    }

    async run() {
        const { gl, canvas } = this
        const engine = this

        this.models = []
        this.modelsToSelect = []
        this.botModels = []
        this.botAIs = []
        this.botAIsByGroup = new Map()
        this.constModels = []

        const panelModel = await PanelModel.create(gl, [-1.0, -1.0, 1.0, 1.0], 'panel')
        const spaceBackground = await SpaceBackground.create(gl)

        this.players = []

        const player = new Player('Player-01')
        const bot = new BotAI('Bot-01', [], player.name)
        this.player = player
        this.botAIs = [bot]
        this.botAIsByGroup.set(bot.group, bot)

        this.players.push(player)
        this.players.push(bot)

        const intersect = new Intersect(canvas.width, canvas.height)
        intersect.mode = 'BBOX'
        this.intersect = intersect


        const rootStats = player.resources.storage

        const redMaterial = new DefaultMaterial(gl)
        redMaterial.uniforms.color = [1.0, 0.0, 0.0]

        const botMaterial = new DefaultMaterial(gl)
        botMaterial.uniforms.color = [0.7, 0.7, 1.0]

        const playerMaterial = new DefaultMaterial(gl)
        playerMaterial.uniforms.color = [0.55, 0.9, 0.75]

        const unitTypes = getUnitTypes()

        function findUnitSpawnPosition(unit, group) {
            const center = engine.models.find((model) =>
                model instanceof CenterModel && model.group === group
            )
            if (!center) {
                throw new Error(`Cannot build for group "${group}" without a center.`)
            }

            const obstacles = getStaticObstacles(engine.models)
            const movableModels = engine.models.filter((model) =>
                model instanceof MovableModel
            )
            const centerRadius = Number.isFinite(center.collisionRadius)
                ? center.collisionRadius
                : 2
            const unitRadius = Number.isFinite(unit.collisionRadius)
                ? unit.collisionRadius
                : 0.5
            const firstRadius = centerRadius + unitRadius + 0.6

            for (let ring = 0; ring < 4; ring++) {
                const radius = firstRadius + ring * 1.5
                for (let index = 0; index < 24; index++) {
                    const angle = index * Math.PI / 12
                    const x = center.position[0] + Math.cos(angle) * radius
                    const z = center.position[2] + Math.sin(angle) * radius
                    const position = [x, center.position[1], z]
                    if (!firstModelHit(unit, position, position, [...obstacles, ...movableModels])) {
                        return [x, center.position[1], z]
                    }
                }
            }

            throw new Error(`Cannot find a free spawn position for group "${group}".`)
        }

        async function buildUnit(type, group, selectable = false, chargeResources = true) {
            const definition = unitTypes[type]
            if (!definition) throw new RangeError(`Unknown unit type "${type}".`)

            const { model: ModelType, defines } = definition
            const unitCount = engine.models.filter((candidate) =>
                candidate.group === group && candidate.defines?.unitType === type
            ).length
            const material = group === player.name ? playerMaterial : botMaterial
            return engine.addModel(ModelType, {
                position: (model) => findUnitSpawnPosition(model, group),
                displayName: `${definition.displayName}-${String(unitCount + 1).padStart(2, '0')}`,
                displayRole: definition.displayRole,
                displayClass: definition.displayClass,
                defines: { ...defines, unitType: type },
                group,
                material,
                selectable,
                chargeResources,
            })
        }

        this.settings.addModel = async (type) => {
            if (!unitTypes[type]) throw new RangeError(`Unknown unit type "${type}".`)
            this.settings.productionMessage = ''
            return buildUnit(type, player.name, true)
        }
        if (!this.gui) this.gui = createGameGui(this)

        const ground = await this.addModel(Geometry.createGround(gl, 128, 10))
        const bounds = [ground.bbox.min[0], ground.bbox.min[2],
            ground.bbox.max[0], ground.bbox.max[2]]
        const layout = createStartingLayout(bounds, this.players.length)
        let centerModel = null
        for (const [index, owner] of this.players.entries()) {
            const isPlayer = owner === player
            const center = await this.addModel(CenterModel, {
                position: layout.bases[index],
                group: owner.name,
                material: isPlayer ? playerMaterial : botMaterial,
                constant: true,
            })
            if (isPlayer) centerModel = center
            await buildUnit('ship', owner.name, isPlayer, false)
        }
        for (const position of layout.resources) {
            await this.addModel(ResourceModel, { position, constant: true })
        }

        //const modelGLTF = await ModelGLTF.create(gl, 'box')
        //modelGLTF.position = [-2, 0, -5]
        //await this.addModel(modelGLTF)

        /*const terrain = await Terrain.create(gl, 10, 40)
        terrain.position = [-20, 0, -20]
        await this.addModel(terrain)*/



        const pathFinding = new PathFinding()
        const renderBuffer = new RenderBuffer(gl, canvas.width, canvas.height)
        const camera = new Camera(
            [centerModel.position[0], 10, centerModel.position[2] + 10],
            centerModel.position,
            'RTS'
        )
        camera.modes = ['RTS']//['RTS', 'FPS', 'TPP']
        const fog = new FogOfWar(bounds, player.name)
        const fogTexture = gl.createTexture()
        gl.activeTexture(gl.TEXTURE0)
        gl.bindTexture(gl.TEXTURE_2D, fogTexture)
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST)
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST)
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
        gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1)
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, fog.size, fog.size, 0,
            gl.RED, gl.UNSIGNED_BYTE, fog.pixels)
        const minimap = await Minimap.create(gl, canvas, bounds, player.name, camera)
        fog.update(this.models)

        const projection = mat4.create()
        mat4.perspectiveNO(projection, 45, canvas.width / canvas.height, 1, 100)

        const botAIsByGroup = this.botAIsByGroup

        function setScene(targetBuffer) {
            if (targetBuffer) {
                gl.bindFramebuffer(gl.FRAMEBUFFER, targetBuffer.fbo)
                gl.viewport(0, 0, targetBuffer.width, targetBuffer.height)
            } else {
                gl.bindFramebuffer(gl.FRAMEBUFFER, null)
                gl.viewport(0, 0, canvas.width, canvas.height)
            }

            gl.enable(gl.DEPTH_TEST)
            gl.depthFunc(gl.LEQUAL)
            gl.clearColor(0.006, 0.009, 0.028, 1.0)
            gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT)
        }

        const selection = createSelection({
            canvas,
            redMaterial,
            modelsToSelect: this.modelsToSelect,
            setBuilding: (building) => this.setBuilding(building),
            intersect,
            projection,
            camera,
            playerGroup: player.name,
            isModelVisible: (model) => fog.isModelVisible(model),
        })
        this.gui.refresh()
        const controls = new Controls(
            canvas,
            camera,
            selection.getSelectedModels,
            () => this.models,
            ground.position[1] + ground.bbox.min[1]
        )

        installCommands({
            canvas,
            models: this.models,
            modelsToSelect: this.modelsToSelect,
            getSelectedModels: selection.getSelectedModels,
            intersect,
            projection,
            camera,
            pathFinding,
            getCanvasPixel: selection.getCanvasPixel,
            getGroundPoint: selection.getGroundPoint,
            playerGroup: player.name,
            isModelVisible: (model) => fog.isModelVisible(model),
        })

        const projectileMaterial = new DefaultMaterial(gl)
        projectileMaterial.uniforms.color = [1.0, 0.45, 0.08]
        const projectileGeometry = {
            position: [
                -0.035, -0.035, -0.035, 0.035, -0.035, -0.035,
                0.035, 0.035, -0.035, -0.035, 0.035, -0.035,
                -0.035, -0.035, 0.035, 0.035, -0.035, 0.035,
                0.035, 0.035, 0.035, -0.035, 0.035, 0.035,
            ],
            indices: [
                0, 1, 2, 0, 2, 3, 4, 6, 5, 4, 7, 6,
                0, 3, 7, 0, 7, 4, 1, 5, 6, 1, 6, 2,
                0, 4, 5, 0, 5, 1, 3, 2, 6, 3, 6, 7,
            ],
        }
        const projectileMesh = await Mesh.create(
            gl,
            projectileMaterial,
            projectileGeometry
        )
        const weaponCooldowns = new Map()
        const projectiles = []

        function removeModel(model) {
            const modelIndex = engine.models.indexOf(model)
            if (modelIndex === -1) return

            if (engine.activeBuilding === model) engine.setBuilding(null)
            if (model instanceof MovableModel) {
                model.setPath([])
                if (controls.controlledModel === model) {
                    model.setPlayerControlled(false)
                    controls.controlledModel = null
                    camera.mode = 'RTS'
                }
            }
            engine.models.splice(modelIndex, 1)
            const selectableIndex = engine.modelsToSelect.indexOf(model)
            if (selectableIndex !== -1) engine.modelsToSelect.splice(selectableIndex, 1)
            const botModelIndex = engine.botModels.indexOf(model)
            if (botModelIndex !== -1) engine.botModels.splice(botModelIndex, 1)
            const constantIndex = engine.constModels.indexOf(model)
            if (constantIndex !== -1) engine.constModels.splice(constantIndex, 1)
            const intersectIndex = intersect.models.indexOf(model)
            if (intersectIndex !== -1) intersect.models.splice(intersectIndex, 1)
            selection.removeModel(model)
            weaponCooldowns.delete(model)

            for (const other of engine.models) {
                if (other.attackTarget === model ||
                    other.shuttleTargets?.includes(model)) {
                    other.setPath([])
                }
            }
            for (const botAI of engine.botAIs) botAI.removeEntity(model)
        }

        function spawnProjectile(shooter, target) {
            if (!shooter.gun) return false
            let fired = false
            for (const muzzlePosition of shooter.gun.getMuzzlePositions()) {
                if (projectiles.length >= 128) break
                if (!shooter.gun.hasLineOfSight(
                    target, muzzlePosition, engine.models, hasLineOfSight
                )) continue
                const projectile = shooter.gun.createProjectile(
                    target, muzzlePosition, createProjectile
                )
                if (!projectile) continue
                projectiles.push(projectile)
                fired = true
            }
            return fired
        }

        let frame = 0
        let lastTime = 0
        let lastGuiRefresh = -Infinity
        let nextAIUpdate = 0

        function cancelHiddenAttackOrders() {
            for (const model of engine.models) {
                if (model.group === player.name && model.attackTarget &&
                    !fog.isModelVisible(model.attackTarget)) {
                    model.setPath([])
                    weaponCooldowns.delete(model)
                }
            }
        }

        function animate(time) {
            const deltaTime = Math.min((time - lastTime) / 1000, 0.05)
            lastTime = time
            frame = (frame + 1) % 4096
            if (time - lastGuiRefresh >= 100) {
                engine.gui.refresh()
                selection.refresh()
                lastGuiRefresh = time
            }

            const previousPositions = new Map(engine.models
                .filter((model) => model instanceof MovableModel || model instanceof BuildingModel)
                .map((model) => [model, [...model.position]]))
            cancelHiddenAttackOrders()
            controls.processInput(deltaTime)
            updateMovements(
                engine.models,
                deltaTime,
                centerModel,
                rootStats,
                botAIsByGroup,
                pathFinding,
                PATH_FINDING_REFRESH
            )
            camera.updateFollow(deltaTime)
            //terrain.updateLOD(camera.position)

            updateProjectiles(projectiles, engine.models, previousPositions, deltaTime, (projectile, target) => {
                botAIsByGroup.get(target.group)?.onShipHit(projectile.source, time)
                if (target.takeDamage(projectile.damage)) removeModel(target)
            })

            fog.update(engine.models)
            cancelHiddenAttackOrders()
            gl.activeTexture(gl.TEXTURE0)
            gl.bindTexture(gl.TEXTURE_2D, fogTexture)
            gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, fog.size, fog.size,
                gl.RED, gl.UNSIGNED_BYTE, fog.pixels)

            for (const model of engine.models) {
                const target = model.attackTarget
                if (!target || !engine.models.includes(target) ||
                    model.group !== player.name) continue

                const distance = Math.hypot(
                    model.position[0] - target.position[0],
                    model.position[2] - target.position[2]
                )
                if (distance > model.attackRange) continue

                model.faceTarget(target, [
                    ...getStaticObstacles(engine.models),
                    ...engine.models.filter((other) => other instanceof MovableModel && other !== model),
                ])
                let weapon = weaponCooldowns.get(model)
                if (!weapon || weapon.target !== target) {
                    weapon = { target, nextShot: 0 }
                    weaponCooldowns.set(model, weapon)
                }
                if (time < weapon.nextShot) continue

                if (spawnProjectile(model, target)) {
                    weapon.nextShot = time + model.gun.timeBetweenShots
                }
            }

            if (time >= nextAIUpdate) {
                nextAIUpdate = time + AI_REFRESH
                for (const botAI of engine.botAIs) {
                    for (const shot of botAI.update(
                        time,
                        engine.models,
                        pathFinding,
                        (type, group) => buildUnit(type, group),
                        [[ground.bbox.min[0], ground.bbox.max[0]], [ground.bbox.min[2], ground.bbox.max[2]]]
                    )) {
                        spawnProjectile(shot.shooter, shot.target)
                    }
                }
            }

            function renderWorld(targetBuffer, worldProjection, viewMatrix, drawStars = false) {
                setScene(targetBuffer)
                if (drawStars) {
                    spaceBackground.render(worldProjection, viewMatrix)
                }
                const uniforms = {
                    projection: worldProjection,
                    camera: viewMatrix,
                    lightDirection: [-0.4, 0.8, 0.35],
                    fogTexture,
                    fogBounds: bounds,
                    frame,
                }
                for (const model of engine.models) {
                    if (model !== ground && fog.isModelVisible(model)) model.render(uniforms)
                }
                for (const projectile of projectiles) {
                    const projectileMatrix = mat4.create()
                    mat4.fromTranslation(projectileMatrix, projectile.position)
                    projectileMesh.render(uniforms, projectileMatrix)
                }
            }

            renderWorld(renderBuffer, projection, camera.getViewMatrix(), true)
            renderWorld(minimap.buffer, minimap.projection, minimap.view)
            minimap.drawMarkers(engine.models, fog)

            setScene(null)
            panelModel.render({
                tex: renderBuffer.tex,
                frame,
            })
            minimap.present(panelModel, frame)

            window.requestAnimationFrame(animate)
        }

        animate(0)

        return {rootStats,settings:this.settings}
    }
}

export default Engine
