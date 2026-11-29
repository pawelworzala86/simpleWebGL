import DefaultMaterial from './material/defaultMaterial.js'
import Mesh from './mesh.js'
import PanelModel from './model/panelModel.js'
import Terrain from './model/terrain.js'
import ShipModel from './model/game/shipModel.js'
import BattleModel from './model/game/battleModel.js'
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
import Scope from './../red/factories/scope.js'
import Model from './model/model.js'

const { mat4 } = glMatrix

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
        this.settings = new Scope({
            activeBuilding: null,
        })
    }

    async addModel(modelOrPromise, options = {}) {
        const { selectable = false, constant = false, ...modelOptions } = options
        const model = typeof modelOrPromise === 'function' &&
            typeof modelOrPromise.create === 'function'
            ? await modelOrPromise.create(this.gl)
            : await modelOrPromise

        if (!(model instanceof Model)) {
            throw new TypeError('addModel expects a Model instance or model class.')
        }

        Object.assign(model, modelOptions)
        this.models.push(model)

        if (selectable) this.modelsToSelect.push(model)
        if (constant) this.constModels.push(model)

        if (typeof model.group === 'string' && model.group !== this.player?.name) {
            this.botModels.push(model)
            let botAI = this.botAIsByGroup.get(model.group)
            if (!botAI) {
                botAI = new BotAI(model.group, [], this.player?.name)
                this.botAIsByGroup.set(model.group, botAI)
                this.botAIs.push(botAI)
            }
            botAI.addEntity(model)
        }

        if (this.intersect &&
            (selectable || constant || this.botModels.includes(model))) {
            this.intersect.addModel(model)
        }

        return model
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


        this.settings.addModel = async function(model) {
            if(model === 'ship') {
                return await engine.addModel(ShipModel, {
                    position: [5, 0, 5],
                    displayName: 'KOPARKA-01',
                    displayRole: 'STATEK WYDOBYWCZY',
                    displayClass: 'WYDOBYWCZA',
                    group: player.name,
                    material: playerMaterial,
                    selectable: true,
                })
            }else if(model === 'battle') {
                return await engine.addModel(BattleModel, {
                    position: [-4, 0, -2],
                    displayName: 'BATTLE-01',
                    displayRole: 'STATEK BATTLE',
                    displayClass: 'BATTLE',
                    group: player.name,
                    material: playerMaterial,
                    selectable: true,
                })
            }
        }


        const redMaterial = new DefaultMaterial(gl)
        redMaterial.uniforms.color = [1.0, 0.0, 0.0]

        const botMaterial = new DefaultMaterial(gl)
        botMaterial.uniforms.color = [0.7, 0.7, 1.0]

        const playerMaterial = new DefaultMaterial(gl)
        playerMaterial.uniforms.color = [0.55, 0.9, 0.75]

        const centerModel = await this.addModel(CenterModel, {
            group: player.name,
            material: playerMaterial,
            constant: true,
        })

        const ground = await this.addModel(Geometry.createGround(gl, 100, 200))

        const shipModel = await this.addModel(ShipModel, {
            position: [5, 0, 5],
            displayName: 'KOPARKA-01',
            displayRole: 'STATEK WYDOBYWCZY',
            displayClass: 'WYDOBYWCZA',
            group: player.name,
            material: playerMaterial,
            selectable: true,
        })

        const shipModel2 = await this.addModel(ShipModel, {
            position: [4, 0, 4],
            displayName: 'TRANSPORT-02',
            displayRole: 'STATEK TRANSPORTOWY',
            displayClass: 'TRANSPORTOWA',
            group: player.name,
            material: playerMaterial,
            selectable: true,
        })

        await this.addModel(ResourceModel, {
            position: [4, 0, -2],
            group: player.name,
            constant: true,
        })

        await this.addModel(ResourceModel, {
            position: [-8, 0, -6],
            group: bot.name,
            constant: true,
        })

        const battleModel = await this.addModel(BattleModel, {
            position: [-4, 0, -2],
            displayName: 'BATTLE-01',
            displayRole: 'STATEK BATTLE',
            displayClass: 'BATTLE',
            group: player.name,
            material: playerMaterial,
            selectable: true,
        })

        const botCenterModel = await this.addModel(CenterModel, {
            position: [-16, 0, -10],
            group: bot.name,
            material: botMaterial,
            constant: true,
        })

        await this.addModel(BattleModel, {
            position: [-12, 0, -8],
            displayName: 'BATTLE-BOT-01',
            displayRole: 'STATEK BATTLE',
            displayClass: 'BATTLE',
            group: bot.name,
            material: botMaterial,
        })

        await this.addModel(ShipModel, {
            position: [-14, 0, -8],
            displayName: 'KOPARKA-BOT-01',
            displayRole: 'STATEK WYDOBYWCZY',
            displayClass: 'WYDOBYWCZA',
            group: bot.name,
            material: botMaterial,
        })

        //const modelGLTF = await ModelGLTF.create(gl, 'box')
        //modelGLTF.position = [-2, 0, -5]
        //await this.addModel(modelGLTF)

        /*const terrain = await Terrain.create(gl, 10, 40)
        terrain.position = [-20, 0, -20]
        await this.addModel(terrain)*/



        const pathFinding = new PathFinding()
        const renderBuffer = new RenderBuffer(gl, canvas.width, canvas.height)

        const projection = mat4.create()
        mat4.perspectiveNO(projection, 45, canvas.width / canvas.height, 1, 100)

        const camera = new Camera([0, 10, 10], [0, 0, 0], 'RTS')
        camera.modes = ['RTS']//['RTS', 'FPS', 'TPP']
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
            gl.clearColor(0.5, 0.5, 0.5, 1.0)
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
        })
        const controls = new Controls(canvas, camera, selection.getSelectedModels, () => this.models)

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

            for (const other of engine.models) {
                if (other.attackTarget === model ||
                    other.shuttleTargets?.includes(model)) {
                    other.setPath([])
                }
            }
            for (const botAI of engine.botAIs) botAI.removeEntity(model)
        }

        function spawnProjectile(shooter, target) {
            if (projectiles.length >= 128) return false

            const muzzleDistance = shooter.collisionRadius + 0.06
            projectiles.push({
                source: shooter,
                target,
                position: [
                    shooter.position[0] + Math.sin(shooter.rotationY) * muzzleDistance,
                    shooter.position[1] + 0.12,
                    shooter.position[2] + Math.cos(shooter.rotationY) * muzzleDistance,
                ],
            })
            return true
        }

        let frame = 0
        let lastTime = 0

        function animate(time) {
            const deltaTime = Math.min((time - lastTime) / 1000, 0.05)
            lastTime = time
            frame = (frame + 1) % 4096

            controls.processInput(deltaTime)
            updateMovements(engine.models, deltaTime, centerModel, rootStats, botAIsByGroup, pathFinding)
            camera.updateFollow(deltaTime)
            //terrain.updateLOD(camera.position)

            const viewMatrix = camera.getViewMatrix()

            setScene(renderBuffer)
            const uniforms = {
                projection,
                camera: viewMatrix,
                lightDirection: [-0.4, 0.8, 0.35],
                frame,
            }
            for (const model of engine.models) {
                model.render(uniforms)
            }

            for (const model of engine.models) {
                const target = model.attackTarget
                if (!target || !engine.models.includes(target) ||
                    model.group !== player.name) continue

                const distance = Math.hypot(
                    model.position[0] - target.position[0],
                    model.position[2] - target.position[2]
                )
                if (distance > model.attackRange) continue

                model.faceTarget(target)
                let weapon = weaponCooldowns.get(model)
                if (!weapon || weapon.target !== target) {
                    weapon = { target, nextShot: 0 }
                    weaponCooldowns.set(model, weapon)
                }
                if (time < weapon.nextShot) continue

                weapon.nextShot = time + 500
                spawnProjectile(model, target)
            }

            for (let index = projectiles.length - 1; index >= 0; index--) {
                const projectile = projectiles[index]
                const target = projectile.target
                if (!engine.models.includes(target)) {
                    projectiles.splice(index, 1)
                    continue
                }

                const targetHeight = target.bbox
                    ? (target.bbox.min[1] + target.bbox.max[1]) / 2
                    : 0.12
                const targetX = target.position[0]
                const targetY = target.position[1] + targetHeight
                const targetZ = target.position[2]
                const directionX = targetX - projectile.position[0]
                const directionY = targetY - projectile.position[1]
                const directionZ = targetZ - projectile.position[2]
                const distance = Math.hypot(directionX, directionY, directionZ)
                const step = 12 * deltaTime

                const targetRadius = Number.isFinite(target.collisionRadius)
                    ? target.collisionRadius
                    : 0
                if (distance <= step + Math.max(0.06, targetRadius * 0.2)) {
                    if (target.group !== player.name) {
                        botAIsByGroup.get(target.group)?.onShipHit(projectile.source, time)
                    }
                    if (target.takeDamage(25)) removeModel(target)
                    projectiles.splice(index, 1)
                    continue
                }

                projectile.position[0] += directionX / distance * step
                projectile.position[1] += directionY / distance * step
                projectile.position[2] += directionZ / distance * step
                const projectileMatrix = mat4.create()
                mat4.fromTranslation(projectileMatrix, projectile.position)
                projectileMesh.render(uniforms, projectileMatrix)
            }

            for (const botAI of engine.botAIs) {
                for (const shot of botAI.update(time, engine.models, pathFinding)) {
                    spawnProjectile(shot.shooter, shot.target)
                }
            }

            setScene(null)
            panelModel.render({
                tex: renderBuffer.tex,
                frame,
            })

            window.requestAnimationFrame(animate)
        }

        animate(0)

        return {rootStats,settings:this.settings}
    }
}

export default Engine
