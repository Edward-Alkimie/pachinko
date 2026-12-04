/**
 * Sakura Shrine board geometry for machine pachinko-v0.3.0: sakura-pachinko/src/level.json (1 unit = 1 pixel
 * of board.png, 120 × 200, y down), except: the dome is raised over the old title plate to a squared arch
 * (superellipse, exponent 2.6, x 8..112, top y = 10), the two branch walls are lengthened to meet it, and the
 * balls spawn higher (y = 26.5, was 37.5).
 * Part of the machine: any change here is a new machine version.
 */
export const SAKURA_LEVEL = {
 "name": "Sakura Shrine",
 "units": "1 art pixel = 1 unit, y down",
 "ball_radius": 2,
 "spawn": {
  "y": 26.5,
  "x_min": 41,
  "x_max": 81
 },
 "pocket": {
  "x0": 8,
  "width": 15,
  "count": 7,
  "exit_y": 148
 },
 "fixed": [
  {
   "k": "fixed",
   "s": "poly",
   "pts": [
    [
     8,
     158
    ],
    [
     8,
     80
    ],
    [
     8.1,
     70.1
    ],
    [
     8.5,
     63.2
    ],
    [
     9.1,
     57.1
    ],
    [
     10,
     51.6
    ],
    [
     11.1,
     46.6
    ],
    [
     12.4,
     41.9
    ],
    [
     14,
     37.5
    ],
    [
     15.8,
     33.5
    ],
    [
     17.9,
     29.8
    ],
    [
     20.2,
     26.4
    ],
    [
     22.7,
     23.3
    ],
    [
     25.4,
     20.5
    ],
    [
     28.4,
     18.1
    ],
    [
     31.7,
     15.9
    ],
    [
     35.2,
     14.1
    ],
    [
     38.9,
     12.7
    ],
    [
     43,
     11.5
    ],
    [
     47.5,
     10.7
    ],
    [
     52.7,
     10.2
    ],
    [
     60,
     10
    ],
    [
     67.3,
     10.2
    ],
    [
     72.5,
     10.7
    ],
    [
     77,
     11.5
    ],
    [
     81.1,
     12.7
    ],
    [
     84.8,
     14.1
    ],
    [
     88.3,
     15.9
    ],
    [
     91.6,
     18.1
    ],
    [
     94.6,
     20.5
    ],
    [
     97.3,
     23.3
    ],
    [
     99.8,
     26.4
    ],
    [
     102.1,
     29.8
    ],
    [
     104.2,
     33.5
    ],
    [
     106,
     37.5
    ],
    [
     107.6,
     41.9
    ],
    [
     108.9,
     46.6
    ],
    [
     110,
     51.6
    ],
    [
     110.9,
     57.1
    ],
    [
     111.5,
     63.2
    ],
    [
     111.9,
     70.1
    ],
    [
     112,
     80
    ],
    [
     113,
     80
    ],
    [
     113,
     158
    ]
   ]
  },
  {
   "k": "fixed",
   "s": "poly",
   "pts": [
    [
     10.2,
     49.1
    ],
    [
     36,
     60
    ]
   ]
  },
  {
   "k": "fixed",
   "s": "poly",
   "pts": [
    [
     109.8,
     49.1
    ],
    [
     84,
     60
    ]
   ]
  },
  {
   "k": "fixed",
   "s": "poly",
   "pts": [
    [
     47,
     64
    ],
    [
     56,
     73
    ]
   ]
  },
  {
   "k": "fixed",
   "s": "poly",
   "pts": [
    [
     73,
     64
    ],
    [
     64,
     73
    ]
   ]
  },
  {
   "k": "fixed",
   "s": "poly",
   "pts": [
    [
     8.5,
     99
    ],
    [
     17.5,
     106
    ],
    [
     17.5,
     132
    ],
    [
     8.5,
     132
    ],
    [
     8.5,
     99
    ]
   ]
  },
  {
   "k": "fixed",
   "s": "poly",
   "pts": [
    [
     112.5,
     99
    ],
    [
     103.5,
     106
    ],
    [
     103.5,
     132
    ],
    [
     112.5,
     132
    ],
    [
     112.5,
     99
    ]
   ]
  },
  {
   "k": "fixed",
   "s": "circle",
   "x": 20,
   "y": 80,
   "r": 4
  },
  {
   "k": "fixed",
   "s": "circle",
   "x": 100,
   "y": 80,
   "r": 4
  },
  {
   "k": "fixed",
   "s": "circle",
   "x": 46,
   "y": 124,
   "r": 3.5,
   "kicker": true
  },
  {
   "k": "fixed",
   "s": "circle",
   "x": 74,
   "y": 124,
   "r": 3.5,
   "kicker": true
  },
  {
   "k": "fixed",
   "s": "circle",
   "x": 37,
   "y": 51,
   "r": 0.7
  },
  {
   "k": "fixed",
   "s": "circle",
   "x": 45,
   "y": 51,
   "r": 0.7
  },
  {
   "k": "fixed",
   "s": "circle",
   "x": 53,
   "y": 51,
   "r": 0.7
  },
  {
   "k": "fixed",
   "s": "circle",
   "x": 61,
   "y": 51,
   "r": 0.7
  },
  {
   "k": "fixed",
   "s": "circle",
   "x": 69,
   "y": 51,
   "r": 0.7
  },
  {
   "k": "fixed",
   "s": "circle",
   "x": 77,
   "y": 51,
   "r": 0.7
  },
  {
   "k": "fixed",
   "s": "circle",
   "x": 85,
   "y": 51,
   "r": 0.7
  },
  {
   "k": "fixed",
   "s": "circle",
   "x": 21,
   "y": 65,
   "r": 0.7
  },
  {
   "k": "fixed",
   "s": "circle",
   "x": 29,
   "y": 65,
   "r": 0.7
  },
  {
   "k": "fixed",
   "s": "circle",
   "x": 93,
   "y": 65,
   "r": 0.7
  },
  {
   "k": "fixed",
   "s": "circle",
   "x": 101,
   "y": 65,
   "r": 0.7
  },
  {
   "k": "fixed",
   "s": "circle",
   "x": 33,
   "y": 72,
   "r": 0.7
  },
  {
   "k": "fixed",
   "s": "circle",
   "x": 41,
   "y": 72,
   "r": 0.7
  },
  {
   "k": "fixed",
   "s": "circle",
   "x": 81,
   "y": 72,
   "r": 0.7
  },
  {
   "k": "fixed",
   "s": "circle",
   "x": 89,
   "y": 72,
   "r": 0.7
  },
  {
   "k": "fixed",
   "s": "circle",
   "x": 37,
   "y": 79,
   "r": 0.7
  },
  {
   "k": "fixed",
   "s": "circle",
   "x": 77,
   "y": 79,
   "r": 0.7
  },
  {
   "k": "fixed",
   "s": "circle",
   "x": 85,
   "y": 79,
   "r": 0.7
  },
  {
   "k": "fixed",
   "s": "circle",
   "x": 33,
   "y": 86,
   "r": 0.7
  },
  {
   "k": "fixed",
   "s": "circle",
   "x": 41,
   "y": 86,
   "r": 0.7
  },
  {
   "k": "fixed",
   "s": "circle",
   "x": 81,
   "y": 86,
   "r": 0.7
  },
  {
   "k": "fixed",
   "s": "circle",
   "x": 89,
   "y": 86,
   "r": 0.7
  },
  {
   "k": "fixed",
   "s": "circle",
   "x": 21,
   "y": 93,
   "r": 0.7
  },
  {
   "k": "fixed",
   "s": "circle",
   "x": 45,
   "y": 93,
   "r": 0.7
  },
  {
   "k": "fixed",
   "s": "circle",
   "x": 77,
   "y": 93,
   "r": 0.7
  },
  {
   "k": "fixed",
   "s": "circle",
   "x": 101,
   "y": 93,
   "r": 0.7
  },
  {
   "k": "fixed",
   "s": "circle",
   "x": 49,
   "y": 100,
   "r": 0.7
  },
  {
   "k": "fixed",
   "s": "circle",
   "x": 57,
   "y": 100,
   "r": 0.7
  },
  {
   "k": "fixed",
   "s": "circle",
   "x": 65,
   "y": 100,
   "r": 0.7
  },
  {
   "k": "fixed",
   "s": "circle",
   "x": 73,
   "y": 100,
   "r": 0.7
  },
  {
   "k": "fixed",
   "s": "circle",
   "x": 53,
   "y": 107,
   "r": 0.7
  },
  {
   "k": "fixed",
   "s": "circle",
   "x": 61,
   "y": 107,
   "r": 0.7
  },
  {
   "k": "fixed",
   "s": "circle",
   "x": 69,
   "y": 107,
   "r": 0.7
  },
  {
   "k": "fixed",
   "s": "circle",
   "x": 49,
   "y": 114,
   "r": 0.7
  },
  {
   "k": "fixed",
   "s": "circle",
   "x": 57,
   "y": 114,
   "r": 0.7
  },
  {
   "k": "fixed",
   "s": "circle",
   "x": 65,
   "y": 114,
   "r": 0.7
  },
  {
   "k": "fixed",
   "s": "circle",
   "x": 73,
   "y": 114,
   "r": 0.7
  },
  {
   "k": "fixed",
   "s": "circle",
   "x": 97,
   "y": 114,
   "r": 0.7
  },
  {
   "k": "fixed",
   "s": "circle",
   "x": 29,
   "y": 121,
   "r": 0.7
  },
  {
   "k": "fixed",
   "s": "circle",
   "x": 61,
   "y": 121,
   "r": 0.7
  },
  {
   "k": "fixed",
   "s": "circle",
   "x": 85,
   "y": 121,
   "r": 0.7
  },
  {
   "k": "fixed",
   "s": "circle",
   "x": 93,
   "y": 121,
   "r": 0.7
  },
  {
   "k": "fixed",
   "s": "circle",
   "x": 25,
   "y": 128,
   "r": 0.7
  },
  {
   "k": "fixed",
   "s": "circle",
   "x": 33,
   "y": 128,
   "r": 0.7
  },
  {
   "k": "fixed",
   "s": "circle",
   "x": 57,
   "y": 128,
   "r": 0.7
  },
  {
   "k": "fixed",
   "s": "circle",
   "x": 65,
   "y": 128,
   "r": 0.7
  },
  {
   "k": "fixed",
   "s": "circle",
   "x": 89,
   "y": 128,
   "r": 0.7
  },
  {
   "k": "fixed",
   "s": "circle",
   "x": 97,
   "y": 128,
   "r": 0.7
  },
  {
   "k": "fixed",
   "s": "poly",
   "pts": [
    [
     23.5,
     139
    ],
    [
     23.5,
     158
    ]
   ]
  },
  {
   "k": "fixed",
   "s": "poly",
   "pts": [
    [
     38.5,
     139
    ],
    [
     38.5,
     158
    ]
   ]
  },
  {
   "k": "fixed",
   "s": "poly",
   "pts": [
    [
     53.5,
     139
    ],
    [
     53.5,
     158
    ]
   ]
  },
  {
   "k": "fixed",
   "s": "poly",
   "pts": [
    [
     68.5,
     139
    ],
    [
     68.5,
     158
    ]
   ]
  },
  {
   "k": "fixed",
   "s": "poly",
   "pts": [
    [
     83.5,
     139
    ],
    [
     83.5,
     158
    ]
   ]
  },
  {
   "k": "fixed",
   "s": "poly",
   "pts": [
    [
     98.5,
     139
    ],
    [
     98.5,
     158
    ]
   ]
  }
 ],
 "spinners": [
  {
   "name": "taiko",
   "cx": 60,
   "cy": 86,
   "arm_length": 7,
   "arms": 3,
   "omega": 4,
   "sprite": "taiko",
   "arm_colliders": [
    {
     "cx": 3.5,
     "cy": 0,
     "angle": 0,
     "half_len": 3.5,
     "half_w": 0.4
    },
    {
     "cx": -1.75,
     "cy": 3.031089,
     "angle": 2.094395102,
     "half_len": 3.5,
     "half_w": 0.4
    },
    {
     "cx": -1.75,
     "cy": -3.031089,
     "angle": 4.188790205,
     "half_len": 3.5,
     "half_w": 0.4
    }
   ]
  },
  {
   "name": "pinwheel_left",
   "cx": 34,
   "cy": 104,
   "arm_length": 6.5,
   "arms": 3,
   "omega": -3,
   "sprite": "pinwheel",
   "arm_colliders": [
    {
     "cx": 3.25,
     "cy": 0,
     "angle": 0,
     "half_len": 3.25,
     "half_w": 0.4
    },
    {
     "cx": -1.625,
     "cy": 2.814583,
     "angle": 2.094395102,
     "half_len": 3.25,
     "half_w": 0.4
    },
    {
     "cx": -1.625,
     "cy": -2.814583,
     "angle": 4.188790205,
     "half_len": 3.25,
     "half_w": 0.4
    }
   ]
  },
  {
   "name": "pinwheel_right",
   "cx": 86,
   "cy": 104,
   "arm_length": 6.5,
   "arms": 3,
   "omega": 3,
   "sprite": "pinwheel",
   "arm_colliders": [
    {
     "cx": 3.25,
     "cy": 0,
     "angle": 0,
     "half_len": 3.25,
     "half_w": 0.4
    },
    {
     "cx": -1.625,
     "cy": 2.814583,
     "angle": 2.094395102,
     "half_len": 3.25,
     "half_w": 0.4
    },
    {
     "cx": -1.625,
     "cy": -2.814583,
     "angle": 4.188790205,
     "half_len": 3.25,
     "half_w": 0.4
    }
   ]
  }
 ],
 "zones": [
  {
   "name": "slide_left",
   "x": 17,
   "y": 48,
   "w": 22,
   "h": 12,
   "force": [
    260,
    60
   ]
  },
  {
   "name": "slide_right",
   "x": 81,
   "y": 48,
   "w": 22,
   "h": 12,
   "force": [
    -260,
    60
   ]
  }
 ],
 "kickers": [
  {
   "x": 46,
   "y": 124,
   "r": 3.5,
   "restitution": 1.3
  },
  {
   "x": 74,
   "y": 124,
   "r": 3.5,
   "restitution": 1.3
  }
 ],
 "bells": [
  {
   "x": 20,
   "y": 80,
   "r": 4,
   "ring_r": 6
  },
  {
   "x": 100,
   "y": 80,
   "r": 4,
   "ring_r": 6
  }
 ]
} as const
