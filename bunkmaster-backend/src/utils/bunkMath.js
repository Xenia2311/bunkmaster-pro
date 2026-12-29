/**
 * How many more classes can be skipped, or must be attended, to stay at or
 * reach `target` percent. Integer arithmetic, so 3/4 at 75% is exactly safe.
 */
function bunkMath(attended, conducted, target) {
  if (conducted === 0) return { canSkip: 0, mustAttend: 0, reachable: true, prediction: "No lectures conducted yet." };

  if (attended * 100 >= target * conducted) {
    if (target <= 0) return { canSkip: null, mustAttend: 0, reachable: true, prediction: "No minimum set." };
    const canSkip = Math.floor((attended * 100 - target * conducted) / target + 1e-9);
    return {
      canSkip, mustAttend: 0, reachable: true,
      prediction: `Can bunk ${canSkip} more class${canSkip === 1 ? "" : "es"} & stay safe.`,
    };
  }
  if (target >= 100) {
    return { canSkip: 0, mustAttend: null, reachable: false, prediction: "100% is out of reach after a missed class." };
  }
  const mustAttend = Math.ceil((target * conducted - attended * 100) / (100 - target) - 1e-9);
  return {
    canSkip: 0, mustAttend, reachable: true,
    prediction: `Attend next ${mustAttend} class${mustAttend === 1 ? "" : "es"} to hit target.`,
  };
}
module.exports = { bunkMath };
