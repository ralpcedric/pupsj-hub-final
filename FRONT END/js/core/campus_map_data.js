/**
 * PUP San Juan Campus - Official Architectural Floor Directory & Spatial Coordinates
 * Based on Campus Main Building Evacuation Blueprints:
 * L-shaped / Chevron Building geometry with Left Wing (West) and Right Wing (East) meeting at Central Lobby/Angle.
 */

export const PUPSJ_CAMPUS_MAP = {
  floors: [
    {
      id: 1,
      name: "Ground Floor",
      shortName: "G",
      subtitle: "Offices, Library, Clinic & Student Services",
      rooms: [
        // Left Wing
        { id: "g_maintenance", name: "Maintenance Room", code: "MAINT", wing: "left", x: 130, y: 390, w: 45, h: 40, type: "service" },
        { id: "g_security", name: "Security Room", code: "SEC", wing: "left", x: 175, y: 360, w: 45, h: 40, type: "service" },
        { id: "g_clinic", name: "Campus Clinic", code: "CLINIC", wing: "left", x: 230, y: 320, w: 60, h: 45, type: "health" },
        { id: "g_library", name: "Campus Library", code: "LIB", wing: "left", x: 200, y: 410, w: 90, h: 70, type: "academic" },
        { id: "g_student_assembly", name: "Student Assembly Office", code: "SAO", wing: "left", x: 270, y: 270, w: 60, h: 50, type: "office" },
        { id: "g_waiting_left", name: "Waiting Area (West)", code: "WAIT-W", wing: "left", x: 170, y: 480, w: 50, h: 40, type: "amenity" },
        { id: "g_cr_male", name: "Male Comfort Room", code: "M-CR", wing: "left", x: 310, y: 330, w: 25, h: 25, type: "restroom" },
        { id: "g_cr_female", name: "Female Comfort Room", code: "F-CR", wing: "left", x: 335, y: 330, w: 25, h: 25, type: "restroom" },
        
        // Central Lobby
        { id: "g_lobby", name: "Main Lobby & Information Kiosk", code: "LOBBY", wing: "center", x: 340, y: 370, w: 60, h: 45, type: "kiosk", isKiosk: true },
        { id: "g_stairs_center", name: "Central Staircase", code: "STAIRS-C", wing: "center", x: 330, y: 220, w: 40, h: 30, type: "stairs" },
        
        // Right Wing
        { id: "g_faculty", name: "Faculty Room", code: "FACULTY", wing: "right", x: 380, y: 260, w: 75, h: 55, type: "faculty" },
        { id: "g_cr_faculty", name: "Faculty Restrooms", code: "CR", wing: "right", x: 425, y: 305, w: 40, h: 25, type: "restroom" },
        { id: "g_pantry", name: "Pantry", code: "PANTRY", wing: "right", x: 410, y: 330, w: 35, h: 25, type: "amenity" },
        { id: "g_oss", name: "Office of Student Services", code: "OSS", wing: "right", x: 455, y: 335, w: 65, h: 50, type: "office" },
        { id: "g_reception", name: "Reception Room", code: "RECEPTION", wing: "right", x: 375, y: 385, w: 50, h: 35, type: "office" },
        { id: "g_cashier", name: "Cashier's Office", code: "CASHIER", wing: "right", x: 410, y: 420, w: 65, h: 40, type: "office" },
        { id: "g_conference", name: "Conference Room", code: "CONF", wing: "right", x: 460, y: 460, w: 60, h: 45, type: "office" },
        { id: "g_guidance", name: "Guidance Office", code: "GUIDANCE", wing: "right", x: 505, y: 505, w: 45, h: 40, type: "office" },
        { id: "g_director", name: "Campus Director's Office", code: "DIRECTOR", wing: "right", x: 535, y: 440, w: 55, h: 45, type: "office" },
        { id: "g_records", name: "Records Room", code: "RECORDS", wing: "right", x: 495, y: 410, w: 40, h: 35, type: "office" },
        { id: "g_waiting_right", name: "Waiting Area (East)", code: "WAIT-E", wing: "right", x: 555, y: 490, w: 45, h: 40, type: "amenity" }
      ],
      hallwayPath: [
        { x: 340, y: 370 }, // Lobby Start (Kiosk)
        { x: 280, y: 330 }, // Left hallway node
        { x: 190, y: 400 }, // Left corridor to Library
        { x: 150, y: 430 }  // Left end
      ],
      eastHallwayPath: [
        { x: 340, y: 370 }, // Lobby Start
        { x: 420, y: 360 }, // East hallway junction
        { x: 480, y: 410 }, // Past OSS / Cashier
        { x: 540, y: 470 }  // East end near Director's Office
      ]
    },
    {
      id: 2,
      name: "Second Floor",
      shortName: "2F",
      subtitle: "Computer Labs, Classrooms & Administrative Head",
      rooms: [
        // Left Wing
        { id: "2f_room209", name: "Room 209", code: "MB 209", wing: "left", x: 230, y: 270, w: 50, h: 45, type: "classroom" },
        { id: "2f_computer_office", name: "Computer Office", code: "COMP-OFF", wing: "left", x: 260, y: 300, w: 50, h: 40, type: "office" },
        { id: "2f_comlab2", name: "Computer Laboratory 2", code: "COMLAB 2", wing: "left", x: 170, y: 350, w: 65, h: 55, type: "laboratory" },
        { id: "2f_comlab1", name: "Computer Laboratory 1", code: "COMLAB 1", wing: "left", x: 220, y: 410, w: 75, h: 60, type: "laboratory" },
        
        // Center
        { id: "2f_lobby", name: "2F Lobby & Stairs", code: "2F-LOBBY", wing: "center", x: 310, y: 380, w: 50, h: 40, type: "lobby" },
        { id: "2f_toilet_top", name: "Toilet (Upper)", code: "CR", wing: "center", x: 320, y: 340, w: 30, h: 25, type: "restroom" },
        { id: "2f_toilet_bottom", name: "Toilet (Lower)", code: "CR", wing: "center", x: 340, y: 365, w: 30, h: 25, type: "restroom" },
        
        // Right Wing (Upper Row)
        { id: "2f_room208", name: "Room 208", code: "MB 208", wing: "right", x: 335, y: 255, w: 50, h: 45, type: "classroom" },
        { id: "2f_room207", name: "Room 207", code: "MB 207", wing: "right", x: 375, y: 295, w: 50, h: 45, type: "classroom" },
        { id: "2f_room206", name: "Room 206", code: "MB 206", wing: "right", x: 420, y: 340, w: 50, h: 45, type: "classroom" },
        { id: "2f_room204", name: "Room 204", code: "MB 204", wing: "right", x: 465, y: 385, w: 50, h: 45, type: "classroom" },
        { id: "2f_room202", name: "Room 202", code: "MB 202", wing: "right", x: 510, y: 430, w: 50, h: 45, type: "classroom" },
        
        // Right Wing (Lower Row)
        { id: "2f_room205", name: "Room 205", code: "MB 205", wing: "right", x: 370, y: 390, w: 50, h: 45, type: "classroom" },
        { id: "2f_room203", name: "Room 203", code: "MB 203", wing: "right", x: 415, y: 435, w: 50, h: 45, type: "classroom" },
        { id: "2f_room201", name: "Room 201 (Office of the Academic Head)", code: "MB 201", wing: "right", x: 460, y: 480, w: 55, h: 45, type: "office", aliases: ["academic head", "acad head", "academic head office", "head office", "room 201", "mb 201"] }
      ]
    },
    {
      id: 3,
      name: "Third Floor",
      shortName: "3F",
      subtitle: "Audio Visual Rooms (AVR) & Lecture Classrooms",
      rooms: [
        // Left Wing
        { id: "3f_lab", name: "Laboratory Room", code: "LAB", wing: "left", x: 235, y: 265, w: 55, h: 45, type: "laboratory" },
        { id: "3f_avr1", name: "Audio Visual Room 1", code: "AVR 1", wing: "left", x: 175, y: 345, w: 65, h: 55, type: "avr", aliases: ["avr 1", "audio visual room 1", "avr"] },
        { id: "3f_avr2", name: "Audio Visual Room 2", code: "AVR 2", wing: "left", x: 220, y: 405, w: 75, h: 60, type: "avr", aliases: ["avr 2", "audio visual room 2"] },
        
        // Center
        { id: "3f_lobby", name: "3F Lobby & Central Stairs", code: "3F-LOBBY", wing: "center", x: 310, y: 380, w: 50, h: 40, type: "lobby" },
        { id: "3f_toilet", name: "Restroom", code: "CR", wing: "center", x: 330, y: 350, w: 30, h: 30, type: "restroom" },
        
        // Right Wing (Upper Row)
        { id: "3f_mb308", name: "Room MB 308", code: "MB 308", wing: "right", x: 335, y: 255, w: 50, h: 45, type: "classroom" },
        { id: "3f_mb307", name: "Room MB 307", code: "MB 307", wing: "right", x: 375, y: 295, w: 50, h: 45, type: "classroom" },
        { id: "3f_mb306", name: "Room MB 306", code: "MB 306", wing: "right", x: 420, y: 340, w: 50, h: 45, type: "classroom" },
        { id: "3f_mb304", name: "Room MB 304", code: "MB 304", wing: "right", x: 465, y: 385, w: 50, h: 45, type: "classroom" },
        { id: "3f_mb302", name: "Room MB 302", code: "MB 302", wing: "right", x: 510, y: 430, w: 50, h: 45, type: "classroom" },
        
        // Right Wing (Lower Row)
        { id: "3f_mb305", name: "Room MB 305", code: "MB 305", wing: "right", x: 370, y: 390, w: 50, h: 45, type: "classroom" },
        { id: "3f_mb303", name: "Room MB 303", code: "MB 303", wing: "right", x: 415, y: 435, w: 50, h: 45, type: "classroom" },
        { id: "3f_mb301", name: "Room MB 301", code: "MB 301", wing: "right", x: 460, y: 480, w: 55, h: 45, type: "classroom" }
      ]
    },
    {
      id: 4,
      name: "Fourth Floor",
      shortName: "4F",
      subtitle: "Gymnasium & Multi-Purpose Hall",
      rooms: [
        // Left Wing
        { id: "4f_mph", name: "Multi-Purpose Hall", code: "MPH", wing: "left", x: 190, y: 370, w: 120, h: 100, type: "hall", aliases: ["multi-purpose hall", "mph", "hall", "assembly hall"] },
        { id: "4f_toilet_left", name: "Restroom (MPH)", code: "CR", wing: "left", x: 130, y: 440, w: 30, h: 30, type: "restroom" },
        { id: "4f_stairs_left", name: "North-West Staircase", code: "STAIRS-NW", wing: "left", x: 265, y: 245, w: 40, h: 30, type: "stairs" },
        
        // Right Wing
        { id: "4f_gym", name: "Campus Gymnasium", code: "GYM", wing: "right", x: 430, y: 380, w: 170, h: 130, type: "gym", isTargetDefault: true, aliases: ["gym", "gymnasium", "court", "basketball court", "covered court", "sports"] },
        { id: "4f_toilet_female", name: "Female Locker & CR", code: "F-CR", wing: "right", x: 535, y: 535, w: 35, h: 25, type: "restroom" },
        { id: "4f_toilet_male", name: "Male Locker & CR", code: "M-CR", wing: "right", x: 510, y: 560, w: 35, h: 25, type: "restroom" },
        { id: "4f_stairs_right", name: "East Staircase", code: "STAIRS-E", wing: "right", x: 565, y: 480, w: 40, h: 30, type: "stairs" }
      ]
    }
  ]
};
