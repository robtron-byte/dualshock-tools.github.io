'use strict';

import { sleep } from '../utils.js';
import { l as tr } from '../translations.js';

// Kurze deutsche Texte für die Werkstatt (sonst Übersetzung des Tools)
const DE = {
  'Stick center calibration': 'Mitte kalibrieren',
  'Calibration in progress': 'Kalibrierung läuft',
  'Start': "Los geht's",
  'Continue': 'Weiter',
  'Done': 'Fertig',
  'Initializing...': 'Wird vorbereitet …',
  'Sampling...': 'Wird gemessen …',
  'Storing calibration...': 'Wird gespeichert …',
  'Stick calibration completed': 'Mitte kalibriert',
};
const l = s => DE[s] || tr(s);

/**
 * Calibration Center Modal Class
 * Handles step-by-step manual stick center calibration
 */
export class CalibCenterModal {
  constructor(controllerInstance, doneCallback = null) {
    this.controller = controllerInstance;
    this.doneCallback = doneCallback;
    this.stored = false;   // calibration confirmed by the controller
    this.finished = false; // result already reported

    this._initEventListeners();

    // Hide the spinner in case it's showing after prior failure
    $("#calibNext").prop("disabled", false);
    $("#btnSpinner").hide();
  }

  /**
   * Initialize event listeners for the calibration modal
   */
  _initEventListeners() {
    $('#calibCenterModal').on('hidden.bs.modal', () => {
      console.log("Closing calibration modal");
      // Closed with the X on the last page: the calibration is stored nevertheless
      if (this.stored) this._report(true, l("Stick calibration completed"));
      if (currentCalibCenterInstance === this) destroyCurrentInstance();
    });
  }

  /**
   * Set progress bar width
   * @param {number} i - Progress percentage (0-100)
   */
  setProgress(i) {
    $("#calib-center-progress").css('width', '' + i + '%')
  }

  /**
   * Remove event listeners
   */
  removeEventListeners() {
    $('#calibCenterModal').off('hidden.bs.modal');
  }

  /**
   * Open the calibration modal
   */
  async open() {
    this.calibrationGenerator = this.calibrationSteps();
    await this.next();
    bootstrap.Modal.getOrCreateInstance('#calibCenterModal').show();
  }

  /**
   * Proceed to the next calibration step (legacy method)
   */
  async next() {
    if (!this.calibrationGenerator) return;
    try {
      const result = await this.calibrationGenerator.next();
      if (result.done) {
        this.calibrationGenerator = null;
      }
    } catch (error) {
      this.calibrationGenerator = null;
      this._fail(error);
    }
  }

  /**
   * Generator function for calibration steps
   */
  async* calibrationSteps() {
    // Step 1: Initial setup
    this._updateUI(1, "Stick center calibration", "Start", true);
    yield 1;

    // Step 2: Initialize calibration
    this._showSpinner("Initializing...");
    await sleep(100);
    await this._multiCalibSticksBegin();
    await this._hideSpinner();

    this._updateUI(2, "Calibration in progress", "Continue", false);
    yield 2;

    // Steps 3-5: Sample calibration data
    for (let sampleStep = 3; sampleStep <= 5; sampleStep++) {
      this._showSpinner("Sampling...");
      await sleep(150);
      await this._multiCalibSticksSample();
      await this._hideSpinner();

      this._updateUI(sampleStep, "Calibration in progress", "Continue", false);
      yield sampleStep;
    }

    // Step 6: Final sampling and storage
    this._showSpinner("Sampling...");
    await this._multiCalibSticksSample();
    await sleep(200);
    $("#calibNextText").text(l("Storing calibration..."));
    await sleep(500);
    await this._multiCalibSticksEnd();
    this.stored = true;
    await this._hideSpinner();

    this._updateUI(6, "Stick center calibration", "Done", true);
    yield 6;

    this._close(true, l("Stick calibration completed"));
  }

  /**
   * "Old" fully automatic stick center calibration
   */
  async multiCalibrateSticks() {
    this.setProgress(0);
    bootstrap.Modal.getOrCreateInstance('#autoCalibCenterModal').show();

    await sleep(1000);

    // Use the controller manager's calibrateSticks method with UI progress updates
    this.setProgress(10);

    try {
      const result = await this.controller.calibrateSticks((progress) => {
        this.setProgress(progress);
      });

      await sleep(500);
      this._close(true, result?.message);
    } catch (error) {
      this._fail(error);
    }
  }

  /**
   * Helper functions for step-by-step manual calibration UI
   */
  async _multiCalibSticksBegin() {
    await this.controller.calibrateSticksBegin();
  }

  async _multiCalibSticksEnd() {
    await this.controller.calibrateSticksEnd();
  }

  async _multiCalibSticksSample() {
    await this.controller.calibrateSticksSample();
  }

  /**
   * Close the calibration modal
   */
  _close(success = false, message = null) {
    this._report(success, message);
    $(".modal.show").modal("hide");
    if (currentCalibCenterInstance === this) destroyCurrentInstance();
  }

  /**
   * Report the result, exactly once
   */
  _report(success, message) {
    if (this.finished) return;
    this.finished = true;
    if (typeof this.doneCallback === 'function') {
      this.doneCallback(success, message);
    }
  }

  /**
   * A calibration step failed: close the modal and report the reason
   */
  _fail(error) {
    console.error("Stick center calibration failed:", error, error?.cause ?? "");
    this._close(false, error?.message || tr("Stick calibration failed"));
  }

  /**
   * Update the UI for a specific calibration step
   */
  _updateUI(step, title, buttonText, allowDismiss) {
    // Hide all step lists and remove active class
    for (let j = 1; j < 7; j++) {
      $("#list-" + j).hide();
      $("#list-" + j + "-calib").removeClass("active");
    }

    // Show current step and mark as active
    $("#list-" + step).show();
    $("#list-" + step + "-calib").addClass("active");

    // Update title and button text
    $("#calibTitle").text(l(title));
    $("#calibNextText").text(l(buttonText));

    // Show/hide cross icon
    if (allowDismiss) {
      $("#calibCross").show();
    } else {
      $("#calibCross").hide();
    }

    // Show/hide Quick calibrate button - only show on step 1 (welcome screen)
    $("#quickCalibBtn").toggle(step === 1);
  }

  /**
   * Show spinner and disable button
   */
  _showSpinner(text) {
    $("#calibNextText").text(l(text));
    $("#btnSpinner").show();
    $("#calibNext").prop("disabled", true);
  }

  /**
   * Hide spinner and enable button
   */
  async _hideSpinner() {
    await sleep(200);
    $("#calibNext").prop("disabled", false);
    $("#btnSpinner").hide();
  }
}

// Global reference to the current calibration instance
let currentCalibCenterInstance = null;

/**
 * Helper function to safely clear the current calibration instance
 */
function destroyCurrentInstance() {
  if (currentCalibCenterInstance) {
    console.log("Destroying current calibration instance");
    currentCalibCenterInstance.removeEventListeners();
    currentCalibCenterInstance = null;
  }
}

/**
 * True while a center calibration window is open (e.g. after a double click)
 */
function isCalibrationOpen() {
  return !!currentCalibCenterInstance && !!document.querySelector('#calibCenterModal.show, #autoCalibCenterModal.show');
}

// Legacy function exports for backward compatibility
export async function calibrate_stick_centers(controller, doneCallback = null) {
  if (isCalibrationOpen()) return;
  destroyCurrentInstance();
  currentCalibCenterInstance = new CalibCenterModal(controller, doneCallback);
  await currentCalibCenterInstance.open();
}

async function calib_next() {
  if (currentCalibCenterInstance) {
    await currentCalibCenterInstance.next();
  }
}

// Function to close current manual calibration and start auto calibration instead
async function quick_calibrate_instead() {
  // calibrationGenerator is only set for the manual calibration: ignore a second click
  if (currentCalibCenterInstance?.calibrationGenerator) {
    // Get the callback from the current instance before closing
    const doneCallback = currentCalibCenterInstance.doneCallback;

    // Close the current manual calibration modal (without calling callback)
    const { controller } = currentCalibCenterInstance;
    currentCalibCenterInstance.doneCallback = null; // Remove callback to avoid double-calling
    currentCalibCenterInstance._close();

    // Start auto calibration with the original callback
    await auto_calibrate_stick_centers(controller, doneCallback);
  }
}

// "Old" fully automatic stick center calibration
export async function auto_calibrate_stick_centers(controller, doneCallback = null) {
  currentCalibCenterInstance = new CalibCenterModal(controller, doneCallback);
  await currentCalibCenterInstance.multiCalibrateSticks();
}

// Legacy compatibility - expose functions to window for HTML onclick handlers
window.calib_next = calib_next;
window.quick_calibrate_instead = quick_calibrate_instead;
