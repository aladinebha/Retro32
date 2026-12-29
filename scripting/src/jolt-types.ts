/** The part of Jolt Physics that `bodies.ts` uses. Its own types name a thousand classes and do not say which of them the small build has. */

export interface JoltVec {
  Set(x: number, y: number, z: number): void;
  GetX(): number;
  GetY(): number;
  GetZ(): number;
}

export interface JoltQuat {
  Set(x: number, y: number, z: number, w: number): void;
  GetX(): number;
  GetY(): number;
  GetZ(): number;
  GetW(): number;
}

export interface JoltName {
  GetIndex(): number;
}

export interface JoltBody {
  GetID(): JoltName;
  IsActive(): boolean;
  GetPosition(): JoltVec;
  GetCenterOfMassPosition(): JoltVec;
  GetRotation(): JoltQuat;
  GetLinearVelocity(): JoltVec;
}

export interface JoltBodies {
  CreateBody(settings: unknown): JoltBody;
  AddBody(name: JoltName, activation: number): void;
  RemoveBody(name: JoltName): void;
  DestroyBody(name: JoltName): void;
  ActivateBody(name: JoltName): void;
  DeactivateBody(name: JoltName): void;
  IsActive(name: JoltName): boolean;
  SetPositionAndRotation(name: JoltName, at: JoltVec, turn: JoltQuat, activation: number): void;
  SetLinearAndAngularVelocity(name: JoltName, linear: JoltVec, angular: JoltVec): void;
  AddLinearAndAngularVelocity(name: JoltName, linear: JoltVec, angular: JoltVec): void;
  MoveKinematic(name: JoltName, at: JoltVec, turn: JoltQuat, dt: number): void;
}

interface Settings {
  mMaxBodies: number;
  mMaxBodyPairs: number;
  mMaxContactConstraints: number;
  mMaxWorkerThreads: number;
  mObjectLayerPairFilter: unknown;
  mBroadPhaseLayerInterface: unknown;
  mObjectVsBroadPhaseLayerFilter: unknown;
}

interface BodySettings {
  mFriction: number;
  mRestitution: number;
  mOverrideMassProperties: number;
  mMassPropertiesOverride: { mMass: number };
  mMaxLinearVelocity: number;
  mMaxAngularVelocity: number;
  mAngularDamping: number;
  mMotionQuality: number;
}

export interface JoltModule {
  JoltSettings: new () => Settings;
  JoltInterface: new (
    settings: Settings,
  ) => {
    Step(dt: number, parts: number): void;
    GetPhysicsSystem(): { SetGravity(v: JoltVec): void; GetBodyInterface(): JoltBodies; OptimizeBroadPhase(): void };
  };
  ObjectLayerPairFilterTable: new (layers: number) => { EnableCollision(a: number, b: number): void };
  BroadPhaseLayer: new (n: number) => object;
  BroadPhaseLayerInterfaceTable: new (layers: number, broad: number) => { MapObjectToBroadPhaseLayer(layer: number, broad: object): void };
  ObjectVsBroadPhaseLayerFilterTable: new (table: object, broad: number, pairs: object, layers: number) => object;
  Vec3: new (x: number, y: number, z: number) => JoltVec;
  RVec3: new (x: number, y: number, z: number) => JoltVec;
  Quat: new (x: number, y: number, z: number, w: number) => JoltQuat;
  SphereShape: new (radius: number) => unknown;
  BoxShape: new (half: JoltVec, round: number) => unknown;
  CylinderShape: new (half: number, radius: number, round: number) => unknown;
  CapsuleShape: new (half: number, radius: number) => unknown;
  SphereShapeSettings: new (radius: number) => unknown;
  BoxShapeSettings: new (half: JoltVec, round: number) => unknown;
  CylinderShapeSettings: new (half: number, radius: number, round: number) => unknown;
  RotatedTranslatedShapeSettings: new (at: JoltVec, turn: JoltQuat, settings: unknown) => { Create(): { Get(): unknown } };
  BodyCreationSettings: new (shape: unknown, at: JoltVec, turn: JoltQuat, motion: number, layer: number) => BodySettings;
  readonly EMotionType_Static: number;
  readonly EMotionType_Kinematic: number;
  readonly EMotionType_Dynamic: number;
  readonly EActivation_Activate: number;
  readonly EActivation_DontActivate: number;
  readonly EMotionQuality_LinearCast: number;
  readonly EOverrideMassProperties_CalculateInertia: number;
  destroy(thing: unknown): void;
  getPointer(thing: unknown): number;
}
