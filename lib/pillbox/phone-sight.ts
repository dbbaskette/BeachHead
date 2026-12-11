import { MathUtils, PerspectiveCamera, Vector3 } from 'three';

/** A fixed reference projection lets a swipe continue past the visible screen edges. */
export class BeachPhoneSight {
  readonly reference = new PerspectiveCamera(45, 1, 0.25, 2800);
  private direction = new Vector3();
  private width = 1;
  private height = 1;

  resize(width: number, height: number) {
    this.width = width;
    this.height = height;
    // Keep a distant figure the same pixel height when the phone rotates.
    const focalPixels = MathUtils.clamp(
      Math.min(width, height) * 2.4,
      760,
      1100,
    );
    this.reference.aspect = width / height;
    this.reference.fov = MathUtils.radToDeg(
      2 * Math.atan(height / (2 * focalPixels)),
    );
    this.reference.position.set(0, 8, -3.2);
    this.reference.lookAt(0, 1, -70);
    this.reference.updateProjectionMatrix();
    this.reference.updateMatrixWorld();
  }

  configure(camera: PerspectiveCamera, zoom: boolean) {
    camera.aspect = this.reference.aspect;
    camera.fov = this.reference.fov;
    camera.zoom = zoom ? 2 : 1;
    camera.position.copy(this.reference.position);
    camera.updateProjectionMatrix();
  }

  followSwipe(camera: PerspectiveCamera, x: number, y: number) {
    this.direction
      .set((x / this.width) * 2 - 1, 1 - (y / this.height) * 2, 0)
      .unproject(this.reference);
    camera.lookAt(this.direction);
  }
}
