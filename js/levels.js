"use strict";
// Difficulty levels 4 to 10: the picture shown and the requirements the scout must pick from (at least one).
(function (root) {
  const LEVELS = {
    "Level 4": { name: "Moderate", img: "img/level-4.jpg", reqs: [
      "Unmaintained rutted dirt trail with loose rocks, sand, erosion ruts and minor washouts",
      "Water crossings up to a foot deep",
      "Mud holes and obstacles up to 18 inches",
      "Short, steep grades",
      "One vehicle wide, with rare options to pass",
    ] },
    "Level 5": { name: "Moderate", img: "img/level-5.jpg", reqs: [
      "Uneven, severely rutted trail with loose rocks, sand and erosion ruts",
      "Water crossings up to 24 inches deep",
      "Mud holes and obstacles up to 24 inches high",
      "Typically the limit for stock SUVs (4x4 required)",
    ] },
    "Level 6": { name: "Challenging", img: "img/level-6.jpg", reqs: [
      "Very rocky, rutted, off-camber trail with severe erosion and loose rock",
      "Obstacles up to 36 inches tall, including ledges",
      "Short, steep grades",
      "Potential for deep water crossings with strong currents",
      "Limit of a high-clearance 4x4 with armor on 33s (rear locker required)",
    ] },
    "Level 7": { name: "Difficult", img: "img/level-7.jpg", reqs: [
      "Off-camber trail with deep holes and large rocks that exceed axle height",
      "Erosion, deep ruts and deep mud holes",
      "Ledges and obstacles up to 5 feet tall",
      "Near-vertical grades",
      "Water crossings with strong currents",
      "Vehicle damage and roll-overs are possible",
      "Front and rear lockers required (minimum tire size 35 inches)",
    ] },
    "Level 8": { name: "Difficult", img: "img/level-7.jpg", reqs: [
      "Typical black-rated trail",
      "Obstacles and ledges up to 7 feet tall",
      "Near-vertical grades are common",
      "Body damage and roll-overs are very possible",
      "Front and rear lockers required (minimum tire size 37 inches)",
    ] },
    "Level 9": { name: "Extreme", img: "img/level-9.jpg", reqs: [
      "Typical double-black trail, for the most advanced off-roaders in a street-legal vehicle",
      "Obstacles and ledges up to 9 feet tall",
      "Near-vertical grades up to 20 feet high",
      "Vehicle damage is likely",
      "Winch and front and rear lockers required (minimum tire size 40 inches)",
    ] },
    "Level 10": { name: "Extreme", img: "img/level-9.jpg", reqs: [
      "Triple-black buggy trail, for very experienced off-roaders with heavily modified, trailered rigs",
      "Obstacles exceeding 10 feet tall",
      "Winch and front and rear lockers required (minimum tire size 40 inches)",
    ] },
  };
  /** Has this card picked its requirements for the level it's on? (Levels 1 to 3 need none.) */
  const done = (card, level) => !LEVELS[level] || (card.levelFor === level && Array.isArray(card.levelReqs) && card.levelReqs.length > 0);
  (root.TN = root.TN || {}).levels = { LEVELS, done };
})(typeof self !== "undefined" ? self : globalThis);
