import type { ExerciseLibraryItem } from "@/types/exercise-library";

/**
 * Базова клінічна бібліотека футбольної реабілітації med-academy (42 вправи),
 * збагачена біомеханічними SVG-анімаціями та типами навантаження.
 */
export const CORE_FOOTBALL_EXERCISES: ExerciseLibraryItem[] = [
  {
    "id": "ham-extender",
    "name": "Askling 'Extender' (Згинання-розгинання лежачи)",
    "muscleGroups": [
      "hamstrings"
    ],
    "joints": [
      "hip",
      "knee"
    ],
    "injuryTags": [
      "hamstring_strain",
      "biceps_femoris",
      "tendinopathy"
    ],
    "phase": "early",
    "defaultSetsReps": "3 підходи × 12 повторень",
    "targetArea": "Мобільність сідничного нерва та задньої поверхні стегна",
    "technique": "Стегно зафіксоване руками строго під 90°. Повільне розгинання гомілки вгору до відчуття легкого комфортного натяжіння. Темп плавний, не форсувати через біль (макс. 2/10).",
    "equipment": "Власна вага",
    "precautions": "Уникати різких рухів у кінцевій точці амплітуди.",
    "source": "Askling C. et al. (BJSM 2013) — L-protocol",
    "exerciseType": "dynamic"
  },
  {
    "id": "ham-ball-curl",
    "name": "Сідничний міст на фітболі (Hamstring Ball Curl)",
    "muscleGroups": [
      "hamstrings",
      "glutes_hips"
    ],
    "joints": [
      "knee",
      "hip"
    ],
    "injuryTags": [
      "hamstring_strain",
      "muscle_weakness"
    ],
    "phase": "intermediate",
    "defaultSetsReps": "3 підходи × 10-12 повторень",
    "targetArea": "Двоголовий м'яз стегна у закритому кінематичному ланцюзі",
    "technique": "Лежачи на спині, п'яти на вершині фітболу. Підняти таз до прямої лінії тіла. Згинаючи коліна, підтягувати м'яч п'ятами до сідниць, утримуючи таз високо. Повільно розігнути ноги назад.",
    "equipment": "Фітбол (Gymball)",
    "precautions": "Не допускати прогину в попереку.",
    "source": "Aspetar Sports Medicine Clinical Practice Guideline",
    "exerciseType": "complex",
    "targetAngle": "Ізометрія (10 сек)",
    "keyframes": [
      {
        "phase": 1,
        "title": "М'яч між колінами",
        "cue": "Коліна зігнуті під 90°, м'яч комфортно розташований між колінами.",
        "img": "/exercises/adductor-squeeze-p1.svg"
      },
      {
        "phase": 2,
        "title": "Активне стискання",
        "cue": "Потужне ізометричне зведення колін всередину, утримання 10 сек.",
        "img": "/exercises/adductor-squeeze-p2.svg",
        "angle_badge": "Ізометрія 10с"
      }
    ]
  },
  {
    "id": "ham-nordic",
    "name": "Нордичні опускання (Nordic Hamstring Exercise)",
    "muscleGroups": [
      "hamstrings"
    ],
    "joints": [
      "knee"
    ],
    "injuryTags": [
      "hamstring_strain",
      "prevention_reinjury"
    ],
    "phase": "late_dynamic",
    "defaultSetsReps": "3 підходи × 5-8 повторень",
    "targetArea": "Ексцентрична сила дистального сухожилка та захист від рецидиву",
    "technique": "Коліна на м'якому килимку, гомілки надійно зафіксовані партнером або під важкою штангою/валиком. Зберігаючи тулуб та стегна в одній лінії, максимально повільно опускатися вперед, опираючись силі тяжіння за рахунок хамстрінгів. В кінці м'яко зловити себе руками і відштовхнутися назад.",
    "equipment": "Фіксатор для гомілок або партнер",
    "precautions": "Доказовий протокол ексцентричного навантаження для профілактики повторних надривів хамстрінга.",
    "source": "FIFA 11+ Prevention Guidelines / F-MARC",
    "exerciseType": "strength",
    "nameEn": "Nordic hamstring curl",
    "targetAngle": "40° нахил",
    "keyframes": [
      {
        "phase": 1,
        "title": "Старт (вертикаль)",
        "cue": "Стоячи на колінах, стопи жорстко зафіксовані. Пряма лінія від колін до плечей.",
        "img": "/exercises/hamstring-nordic-curl-p1.svg"
      },
      {
        "phase": 2,
        "title": "Ексцентрика (нахил)",
        "cue": "Повільне падіння вперед (3–4 сек). Тіло пряме, руки готові до м'якого торкання підлоги.",
        "img": "/exercises/hamstring-nordic-curl-p2.svg",
        "angle_badge": "40° нахил"
      }
    ]
  },
  {
    "id": "ham-rdl-single",
    "name": "Румунська тяга на одній нозі (Single Leg RDL)",
    "muscleGroups": [
      "hamstrings",
      "glutes_hips"
    ],
    "joints": [
      "hip"
    ],
    "injuryTags": [
      "hamstring_strain",
      "hip_imbalance"
    ],
    "phase": "intermediate",
    "defaultSetsReps": "3 підходи × 8-10 повторень на кожну ногу",
    "targetArea": "Ексцентричний контроль на довгих довжинах волокна",
    "technique": "Опорне коліно злегка пом'якшене (15-20°). З прямою спиною нахиляти корпус уперед, одночасно відводячи вільну ногу назад до паралелі з підлогою. Відчути піковий натяг задньої поверхні опорної ноги та повернутися зусиллям сідниці.",
    "equipment": "Гантель або гиря (дозування визначає лікар)",
    "source": "Aspetar Hamstring Protocol (van Dyk et al., 2019)",
    "exerciseType": "functional",
    "targetAngle": "Горизонт (Т-форма)",
    "keyframes": [
      {
        "phase": 1,
        "title": "Старт (стійка)",
        "cue": "Стійка на одній нозі, коліно м'яке (15°), таз паралельний підлозі.",
        "img": "/exercises/hamstring-sl-rdl-p1.svg"
      },
      {
        "phase": 2,
        "title": "Нахил (Т-форма)",
        "cue": "Одночасне відведення задньої ноги та нахил тулуба в єдину пряму лінію.",
        "img": "/exercises/hamstring-sl-rdl-p2.svg",
        "angle_badge": "Т-форма"
      }
    ]
  },
  {
    "id": "ham-diver",
    "name": "Askling 'The Diver' (Ластівка з динамічною стабілізацією)",
    "muscleGroups": [
      "hamstrings",
      "core_lumbar"
    ],
    "joints": [
      "hip",
      "spine"
    ],
    "injuryTags": [
      "hamstring_strain",
      "functional_return"
    ],
    "phase": "late_dynamic",
    "defaultSetsReps": "3 підходи × 6-8 повторень",
    "targetArea": "Динамічний контроль хамстрінгів у повному розтягуванні корпусу",
    "technique": "Стоячи на одній нозі, одночасно нахиляти тулуб уперед та розводити руки в боки («літак»), згинаючи опорне стегно до 90°. Контролювати горизонтальний рівень тазу без перекосу.",
    "equipment": "Власна вага",
    "source": "Askling C. et al. (BJSM 2014) — L-protocol",
    "exerciseType": "functional"
  },
  {
    "id": "ham-slider-curls",
    "name": "Ексцентричні згинання зі слайдерами на одній нозі (Single Leg Slider Curl)",
    "muscleGroups": [
      "hamstrings"
    ],
    "joints": [
      "knee",
      "hip"
    ],
    "injuryTags": [
      "hamstring_strain",
      "muscle_weakness"
    ],
    "phase": "intermediate",
    "defaultSetsReps": "3 підходи × 8 повторень на ногу",
    "targetArea": "Ізольована ексцентрика напівсухожилкового та двоголового м'яза",
    "technique": "Лежачи на спині, підйом тазу у міст на двох ногах. Відриваємо одну ногу, а опорну п'яту на слайдері повільно випрямляємо вперед за 3-4 секунди, утримуючи таз у повітрі.",
    "equipment": "Слайд-диск / рушник",
    "source": "Bourne et al., BJSM (Eccentric Hamstring Training)",
    "exerciseType": "dynamic",
    "targetAngle": "90° у коліні",
    "keyframes": [
      {
        "phase": 1,
        "title": "Старт (0°)",
        "cue": "Лежачи на спині, п'яти на слайдерах/м'ячі, таз піднятий, ноги прямі.",
        "img": "/exercises/hamstring-slider-curl-p1.svg"
      },
      {
        "phase": 2,
        "title": "Згинання (90°)",
        "cue": "Підтягніть п'яти до сідниць, утримуючи таз високо. Контрольована ексцентрика на поверненні.",
        "img": "/exercises/hamstring-slider-curl-p2.svg",
        "angle_badge": "90° у коліні"
      }
    ]
  },
  {
    "id": "ham-high-box-bridge",
    "name": "Сідничний міст із п'ятами на високій тумбі (High Box Bridge 90°/90°)",
    "muscleGroups": [
      "hamstrings",
      "glutes_hips"
    ],
    "joints": [
      "knee",
      "hip"
    ],
    "injuryTags": [
      "hamstring_strain",
      "proximal_tendinopathy"
    ],
    "phase": "early",
    "defaultSetsReps": "4 підходи × 15-20 сек утримання",
    "targetArea": "Ізометрична активація проксимального сухожилка біля сідничного бугра",
    "technique": "П'яти стоять на краю тумби або лави висотою 40 см, кут у колінах 90°. Відриваємо таз від підлоги на 5-10 см і фіксуємо ізометричне напруження без спазму.",
    "equipment": "Степ / гімнастична лава",
    "source": "Askling L-protocol / Tendinopathy Rehabilitation",
    "exerciseType": "isometric",
    "targetAngle": "180° лінія",
    "keyframes": [
      {
        "phase": 1,
        "title": "Старт (0°)",
        "cue": "Лежачи на спині, стопи на ширині тазу, коліна зігнуті ~90°, спина нейтральна.",
        "img": "/exercises/hamstring-bridge-p1.svg"
      },
      {
        "phase": 2,
        "title": "Підйом таза (180°)",
        "cue": "Підйом таза за рахунок стискання сідниць. Пряма лінія: плече — таз — коліно.",
        "img": "/exercises/hamstring-bridge-p2.svg",
        "angle_badge": "180° лінія"
      }
    ]
  },
  {
    "id": "ham-kick-whipping",
    "name": "Динамічні замахи та хлест назад у стійці (Hamstring Whip)",
    "muscleGroups": [
      "hamstrings"
    ],
    "joints": [
      "hip",
      "knee"
    ],
    "injuryTags": [
      "hamstring_strain",
      "fifa_rtp_clearance"
    ],
    "phase": "late_dynamic",
    "defaultSetsReps": "3 підходи × 12 динамічних захльостів",
    "targetArea": "Швидкісне скорочення у фазі пізнього виносу ноги під час спринту",
    "technique": "Тримаючись за стійку, активний винос стегна вперед з наступним потужним пружним захльостом п'яти до сідниці у футбольному спринтерському патерні.",
    "equipment": "Власна вага",
    "source": "FIFA Return-to-Play Sprint Clearance Protocol",
    "exerciseType": "dynamic"
  },
  {
    "id": "knee-quad-sets",
    "name": "Ізометричні квадріцепс-сети (Quad Sets)",
    "muscleGroups": [
      "quadriceps",
      "knee_joint"
    ],
    "joints": [
      "knee"
    ],
    "injuryTags": [
      "acl_tear",
      "meniscus",
      "quad_contusion",
      "patellar_tendon"
    ],
    "phase": "early",
    "defaultSetsReps": "3 підходи × 10 повторень (утримання 6 сек)",
    "targetArea": "Медіальний широкий м'яз (VMO) та розгинальний апарат коліна",
    "technique": "Лежачи на спині, невеликий валик під підколінною ямкою. Ізометрично напружувати передню поверхню стегна, вдавлюючи коліно вниз у кушетку та підтягуючи надколінок догори.",
    "equipment": "Рушник / валик",
    "precautions": "Базовий протокол активації після пластики ПКС або артроскопії меніска.",
    "source": "Melbourne ACL Rehabilitation Guide 2.0",
    "exerciseType": "isometric",
    "nameEn": "Quad isometric",
    "targetAngle": "0° (тиск униз)",
    "keyframes": [
      {
        "phase": 1,
        "title": "Старт",
        "cue": "Сядьте з прямою спиною, валик під підколінною ямкою, нога розслаблена.",
        "img": "/exercises/lib1-phase1.svg"
      },
      {
        "phase": 2,
        "title": "Пік (Ізометрія)",
        "cue": "Тисніть коліном на валик униз, носок натягніть на себе. Фіксація 15 сек.",
        "img": "/exercises/lib1-phase2.svg",
        "angle_badge": "Тиск ↓"
      }
    ]
  },
  {
    "id": "knee-straight-leg-raise",
    "name": "Підйом прямої ноги в 4 напрямках (SLR Protocol)",
    "muscleGroups": [
      "quadriceps",
      "glutes_hips",
      "core_lumbar"
    ],
    "joints": [
      "hip",
      "knee"
    ],
    "injuryTags": [
      "acl_tear",
      "meniscus",
      "post_op"
    ],
    "phase": "early",
    "defaultSetsReps": "3 підходи × 12 повторень (на спині, боці та животі)",
    "targetArea": "Прямий м'яз стегна без тиску на тибіофеморальний суглоб",
    "technique": "Суворе випрямлення коліна в замок. Підйом ноги на 30 см від підлоги, утримання 2 секунди у верхній точці, плавне опускання.",
    "equipment": "Власна вага",
    "source": "American Physical Therapy Association (APTA) Knee Guidelines",
    "exerciseType": "dynamic",
    "nameEn": "Straight Leg Raise",
    "targetAngle": "35°",
    "keyframes": [
      {
        "phase": 1,
        "title": "Старт (0°)",
        "cue": "Лежачи на спині, поперек притиснутий. Здорова нога зігнута для балансу.",
        "img": "/exercises/lib2-phase1.svg"
      },
      {
        "phase": 2,
        "title": "Підйом (35°)",
        "cue": "Коліно строго пряме (0° згинання). Підйом до 35°, затримка 2 секунди вгорі.",
        "img": "/exercises/lib2-phase2.svg",
        "angle_badge": "35°"
      }
    ]
  },
  {
    "id": "knee-spanish-squat",
    "name": "Іспанський присід з еспандером (Spanish Squat)",
    "muscleGroups": [
      "quadriceps",
      "knee_joint"
    ],
    "joints": [
      "knee",
      "hip"
    ],
    "injuryTags": [
      "patellar_tendon",
      "jumper_knee",
      "quad_tendinopathy",
      "acl_tear"
    ],
    "phase": "intermediate",
    "defaultSetsReps": "4 підходи × 8-10 повторень (темп 3-2-3)",
    "targetArea": "Сухожилок чотириголового м'яза та зв'язка надколінка",
    "technique": "Жорсткий джгут / еспандер зафіксований на висоті колін і одягнений за підколінні ямки обох ніг. Присідати до кута 70-80° із суворо вертикальною гомілкою та прямим корпусом. Утримати 2-3 секунди у нижній точці.",
    "equipment": "Силовий еспандер (Power Band)",
    "precautions": "Знижує компресійний стрес на пателофеморальний суглоб при вираженому тендиніті.",
    "source": "Rio E. et al. (BJSM 2015) — Patellar Tendinopathy Protocol",
    "exerciseType": "strength"
  },
  {
    "id": "knee-step-downs",
    "name": "Ексцентричні сходинки вниз (Poliquin / Petersen Step-Down)",
    "muscleGroups": [
      "quadriceps",
      "glutes_hips",
      "knee_joint"
    ],
    "joints": [
      "knee",
      "ankle"
    ],
    "injuryTags": [
      "acl_tear",
      "patellar_pain",
      "meniscus"
    ],
    "phase": "intermediate",
    "defaultSetsReps": "3 підходи × 10 повторень на ногу",
    "targetArea": "Ексцентричний контроль квадріцепса та запобігання вальгусному завалу",
    "technique": "Стоячи однією ногою на тумбі або сходинці 15-20 см, повільно опускати п'яту другої ноги до торкання підлоги, контролюючи щоб коліно опорної ноги дивилося строго по вектору 2-го пальця стопи.",
    "equipment": "Степ-платформа 15-20 см",
    "source": "Petersen et al., Patellofemoral Pain Clinical Consensus",
    "exerciseType": "dynamic",
    "targetAngle": "35° тилкове згинання",
    "keyframes": [
      {
        "phase": 1,
        "title": "Вихідний випад (90°)",
        "cue": "Випад перед стіною, носок на відстані 10 см, коліно вертикально над гомілкостопом.",
        "img": "/exercises/ankle-weightbearing-lunge-p1.svg"
      },
      {
        "phase": 2,
        "title": "Мобільність гомілкостопу (35°)",
        "cue": "Просування коліна вперед до стіни без відриву п'яти від підлоги (дорсифлексія 35°).",
        "img": "/exercises/ankle-weightbearing-lunge-p2.svg",
        "angle_badge": "35° мобільність"
      }
    ]
  },
  {
    "id": "knee-single-hop-stick",
    "name": "Стрибок на одній нозі з м'якою фіксацією (Single Leg Hop & Stick)",
    "muscleGroups": [
      "quadriceps",
      "calves_achilles",
      "knee_joint"
    ],
    "joints": [
      "knee",
      "ankle",
      "hip"
    ],
    "injuryTags": [
      "acl_tear",
      "fifa_rtp_clearance",
      "meniscus"
    ],
    "phase": "late_dynamic",
    "defaultSetsReps": "3 підходи × 6 стрибків",
    "targetArea": "Динамічна реактивна стабільність та пліометричний контроль",
    "technique": "Стрибок вперед з однієї ноги на 60-80 см із м'яким приземленням на ту саму ногу, кут у коліні 45°, повна фіксація балансу та нерухомість протягом 3 секунд без підскоків.",
    "equipment": "Розмітка / конуси",
    "precautions": "Виконується лише при LSI силі розгинання > 85%.",
    "source": "Melbourne ACL Guide 2.0 / Grindem et al. (2016)",
    "exerciseType": "plyometric",
    "nameEn": "Single leg hops",
    "targetAngle": "90° виніс",
    "keyframes": [
      {
        "phase": 1,
        "title": "Контакт / Заряд",
        "cue": "Пружне приземлення на передню частину стопи, атлетичний нахил.",
        "img": "/exercises/hamstring-plyo-p1.svg"
      },
      {
        "phase": 2,
        "title": "Виніс стегна (90°)",
        "cue": "Вибуховий виніс стегна вперед-вгору до 90°, потрійний розгин опорної ноги.",
        "img": "/exercises/hamstring-plyo-p2.svg",
        "angle_badge": "90° виніс"
      }
    ]
  },
  {
    "id": "knee-wall-sit-iso",
    "name": "Ізометричний стільчик біля стіни під кутом 60° (Wall Sit Isometric)",
    "muscleGroups": [
      "quadriceps",
      "knee_joint"
    ],
    "joints": [
      "knee"
    ],
    "injuryTags": [
      "patellar_tendon",
      "jumper_knee"
    ],
    "phase": "early",
    "defaultSetsReps": "5 підходів × 45 секунд (відпочинок 2 хв)",
    "targetArea": "Анальгетичний ефект на зв'язку надколінка за протоколом Rio et al.",
    "technique": "Спина щільно притиснута до стіни, коліна зігнуті рівно під кутом 60° (не 90° для зменшення пателофеморального тиску). Гомілки вертикальні. Рівномірне дихання.",
    "equipment": "Стіна",
    "precautions": "Знижує больову чутливість у зв'язці надколінка перед початком функціональних навантажень.",
    "source": "Rio E. et al. (BJSM 2015) — Isometric Analgesia Protocol",
    "exerciseType": "isometric",
    "targetAngle": "90° стілець",
    "keyframes": [
      {
        "phase": 1,
        "title": "Притиск до стіни",
        "cue": "Спина та крижі притиснуті до стіни, стопи винесені вперед на 40-50 см.",
        "img": "/exercises/quad-wallsit-p1.svg"
      },
      {
        "phase": 2,
        "title": "Ізометрія (90°)",
        "cue": "Стегна строго горизонтальні, гомілки вертикальні. Утримання 30-45 сек.",
        "img": "/exercises/quad-wallsit-p2.svg",
        "angle_badge": "90° стілець"
      }
    ]
  },
  {
    "id": "knee-lateral-band-walk",
    "name": "Проходка крабом з амортизатором (Monster Band Walk)",
    "muscleGroups": [
      "glutes_hips",
      "quadriceps",
      "knee_joint"
    ],
    "joints": [
      "hip",
      "knee"
    ],
    "injuryTags": [
      "acl_tear",
      "knee_valgus",
      "patellar_pain"
    ],
    "phase": "intermediate",
    "defaultSetsReps": "3 підходи × 15 кроків вліво та вправо",
    "targetArea": "Середній сідничний м'яз для контролю динамічного вальгусу коліна",
    "technique": "Амортизатор на рівні стоп або щиколоток. Напівприсід 30°, коліна розведені на ширину стоп. Кроки вбік без зближення колін і без розгойдування плечима.",
    "equipment": "Міні-бенд середнього опору",
    "source": "Distefano et al., JOSPT (Gluteal Muscle Activation)",
    "exerciseType": "functional"
  },
  {
    "id": "knee-deceleration-90",
    "name": "Футбольне гальмування зі спринту на 90° (Deceleration & Cut Drill)",
    "muscleGroups": [
      "quadriceps",
      "knee_joint",
      "adductors"
    ],
    "joints": [
      "knee",
      "ankle",
      "hip"
    ],
    "injuryTags": [
      "acl_tear",
      "fifa_rtp_clearance"
    ],
    "phase": "late_dynamic",
    "defaultSetsReps": "4 серії × 4 повторення з паузою 60 сек",
    "targetArea": "Ексцентричне поглинання удару та зміна вектора бігу на полі",
    "technique": "Спринт 10 метрів з 80% швидкістю -> різке трикрокове гальмування перед фішкою -> зниження центру ваги і поворот на 90° убік без вальгусного завалу коліна.",
    "equipment": "Конуси на газоні",
    "source": "FIFA 11+ Agility & Deceleration Protocol",
    "exerciseType": "plyometric"
  },
  {
    "id": "groin-copenhagen-short",
    "name": "Копенгагенська планка (Copenhagen Adduction) — Коротка",
    "muscleGroups": [
      "adductors",
      "core_lumbar"
    ],
    "joints": [
      "groin",
      "hip"
    ],
    "injuryTags": [
      "groin_pain",
      "adductor_longus",
      "pubalgia"
    ],
    "phase": "early",
    "defaultSetsReps": "3 підходи × 15-20 сек на кожну сторону",
    "targetArea": "Довгий та великий привідні м'язи стегна у статичному режимі",
    "technique": "Бічна планка, де коліно верхньої ноги лежить на лаві або підтримується партнером, нижня нога вільно висить під лавою. Утримувати пряму лінію тулуба та тазу без провисання.",
    "equipment": "Гімнастична лава",
    "source": "Harøy et al. (BJSM 2017) — Copenhagen Adduction Protocol",
    "exerciseType": "isometric",
    "nameEn": "Copenhagen adduction plank",
    "targetAngle": "180° планка",
    "keyframes": [
      {
        "phase": 1,
        "title": "Опора на лаву",
        "cue": "Верхня нога внутрішньою стороною на лаві (коліно або гомілка), лікоть під плечем, таз рівний.",
        "img": "/exercises/adductor-copenhagen-p1.svg"
      },
      {
        "phase": 2,
        "title": "Повна планка (180°)",
        "cue": "Підйом таза в єдину пряму лінію, нижня нога підтягується до лави або утримується в повітрі. Утримання 15-20 сек.",
        "img": "/exercises/adductor-copenhagen-p2.svg",
        "angle_badge": "180° планка"
      }
    ]
  },
  {
    "id": "groin-copenhagen-long",
    "name": "Копенгагенська планка (Copenhagen Adduction) — Довгий важіль",
    "muscleGroups": [
      "adductors",
      "core_lumbar"
    ],
    "joints": [
      "groin",
      "hip"
    ],
    "injuryTags": [
      "groin_pain",
      "prevention_reinjury"
    ],
    "phase": "late_dynamic",
    "defaultSetsReps": "3 підходи × 8-10 динамічних підйомів",
    "targetArea": "Максимальна ексцентрична сила та профілактика пахових травм",
    "technique": "Опора на лаву здійснюється лише внутрішнім краєм стопи / гомілкостопом верхньої ноги. Підйом нижньої ноги до торкання дна лави і плавне опускання.",
    "equipment": "Лава",
    "precautions": "Не виконувати при гострому запаленні окістя лобкової кістки.",
    "source": "Harøy et al. (BJSM 2017) — Copenhagen Adduction Protocol",
    "exerciseType": "strength",
    "nameEn": "Copenhagen adduction plank",
    "targetAngle": "180° планка",
    "keyframes": [
      {
        "phase": 1,
        "title": "Опора на лаву",
        "cue": "Верхня нога внутрішньою стороною на лаві (коліно або гомілка), лікоть під плечем, таз рівний.",
        "img": "/exercises/adductor-copenhagen-p1.svg"
      },
      {
        "phase": 2,
        "title": "Повна планка (180°)",
        "cue": "Підйом таза в єдину пряму лінію, нижня нога підтягується до лави або утримується в повітрі. Утримання 15-20 сек.",
        "img": "/exercises/adductor-copenhagen-p2.svg",
        "angle_badge": "180° планка"
      }
    ]
  },
  {
    "id": "groin-ball-squeeze",
    "name": "Стискання м'яча між колінами (Isometric Squeeze)",
    "muscleGroups": [
      "adductors"
    ],
    "joints": [
      "groin",
      "hip"
    ],
    "injuryTags": [
      "groin_pain",
      "adductor_strain"
    ],
    "phase": "early",
    "defaultSetsReps": "4 підходи × 10 сек (70% зусилля)",
    "targetArea": "Ізометрична активація привідного комплексу під кутом 45° та 0°",
    "technique": "Лежачи на спині, коліна зігнуті на 45°. М'яч розміщений між внутрішніми виростками колін. Плавне нарощування тиску до 70% максимуму, утримання 10 секунд.",
    "equipment": "М'яч медичний / пілатес",
    "source": "Hølmich P. et al. (The Lancet) — Groin Rehabilitation Protocol",
    "exerciseType": "isometric",
    "nameEn": "Adductor squeeze",
    "targetAngle": "Ізометрія (тиск 10с)",
    "keyframes": [
      {
        "phase": 1,
        "title": "М'яч між колінами",
        "cue": "Лежачи на спині, коліна зігнуті під 90°, м'яч або блок зафіксований між колінами.",
        "img": "/exercises/adductor-squeeze-p1.svg"
      },
      {
        "phase": 2,
        "title": "Стискання (тиск)",
        "cue": "Потужне симетричне стискання м'яча колінами. Утримання тиску 10 сек.",
        "img": "/exercises/adductor-squeeze-p2.svg",
        "angle_badge": "Ізометрія 10с"
      }
    ]
  },
  {
    "id": "groin-slider-lunge",
    "name": "Бокові випади зі слайдером (Lateral Slide Lunge)",
    "muscleGroups": [
      "adductors",
      "glutes_hips"
    ],
    "joints": [
      "groin",
      "hip",
      "knee"
    ],
    "injuryTags": [
      "groin_pain",
      "functional_return"
    ],
    "phase": "intermediate",
    "defaultSetsReps": "3 підходи × 8 повторень на ногу",
    "targetArea": "Ексцентричне розтягування аддуктора під навантаженням власної ваги",
    "technique": "Стоячи, одна нога на ковзному диску (слайдері). Згинаючи опорне коліно і відводячи таз назад, плавно відводити ногу на слайдері вбік до відчутного розтягування паху, потім притягнути ногу назад зусиллям аддуктора.",
    "equipment": "Слайд-диск (Slider) / рушник на паркеті",
    "source": "Aspetar Adductor Protocol / Serner et al. (2020)",
    "exerciseType": "strength",
    "nameEn": "Eccentric adductor slide",
    "targetAngle": "Ексцентрика 3-4с",
    "keyframes": [
      {
        "phase": 1,
        "title": "Широка стійка",
        "cue": "Широка стійка або слайдер під робочою ногою, корпус зафіксований.",
        "img": "/exercises/adductor-lateral-lunge-p1.svg"
      },
      {
        "phase": 2,
        "title": "Ексцентричний випад (90°)",
        "cue": "Повільне підконтрольне розведення ніг (3-4 сек) з контрольованим навантаженням аддукторів.",
        "img": "/exercises/adductor-lateral-lunge-p2.svg",
        "angle_badge": "90° випад"
      }
    ]
  },
  {
    "id": "groin-cable-adduction",
    "name": "Приведення стегна на нижньому блоці кросовера / гумі (Cable Hip Adduction)",
    "muscleGroups": [
      "adductors"
    ],
    "joints": [
      "groin",
      "hip"
    ],
    "injuryTags": [
      "adductor_longus",
      "muscle_weakness"
    ],
    "phase": "intermediate",
    "defaultSetsReps": "3 підходи × 10-12 повторень",
    "targetArea": "Ізольована динамічна гіпертрофія привідних м'язів",
    "technique": "Манжета закріплена на щиколотці робочої ноги. Стоячи боком до кросовера, виконувати приведення ноги перед опорною кінцівкою, контролюючи повільну фазу повернення 3 сек.",
    "equipment": "Кросовер або амортизатор з манжетою",
    "source": "Hølmich P. et al. — Conservative Groin Treatment",
    "exerciseType": "machine",
    "targetAngle": "Приведення за вісь",
    "keyframes": [
      {
        "phase": 1,
        "title": "Відведення назовні",
        "cue": "Манжета на щиколотці, нога відведена убік до блоку/еспандера.",
        "img": "/exercises/adductor-band-pull-p1.svg"
      },
      {
        "phase": 2,
        "title": "Приведення за вісь",
        "cue": "Потужне приведення ноги всередину з перетинанням середньої лінії тіла.",
        "img": "/exercises/adductor-band-pull-p2.svg",
        "angle_badge": "Приведення за вісь"
      }
    ]
  },
  {
    "id": "groin-speed-skater-hops",
    "name": "Бокові стрибки ковзаняра з балансом (Skater Hops)",
    "muscleGroups": [
      "adductors",
      "glutes_hips",
      "ankle_joint"
    ],
    "joints": [
      "groin",
      "hip",
      "knee",
      "ankle"
    ],
    "injuryTags": [
      "groin_pain",
      "fifa_rtp_clearance"
    ],
    "phase": "late_dynamic",
    "defaultSetsReps": "3 підходи × 10 бокових стрибків",
    "targetArea": "Швидкісне гальмування у фронтальній площині для футболіста",
    "technique": "Потужний поштовх однією ногою вбік на 1-1.5 метра, приземлення на протилежну ногу з м'якою фіксацією коліна та контролем тазу без просідання в пах.",
    "equipment": "Власна вага",
    "source": "FIFA Return-to-Play Lateral Deceleration Protocol",
    "exerciseType": "plyometric",
    "targetAngle": "Латеральний стрибок",
    "keyframes": [
      {
        "phase": 1,
        "title": "Заряд на нозі",
        "cue": "Опорне коліно зігнуте на 60°, корпус в атлетичному нахилі, вільна нога ззаду.",
        "img": "/exercises/quad-skater-p1.svg"
      },
      {
        "phase": 2,
        "title": "М'яке приземлення",
        "cue": "Латеральний стрибок на іншу ногу із м'якою амортизацією та фіксацією балансу.",
        "img": "/exercises/quad-skater-p2.svg",
        "angle_badge": "Амортизація"
      }
    ]
  },
  {
    "id": "ankle-eccentric-heel-drop",
    "name": "Ексцентричний Heel-Drop Альфредсона (Alfredson Protocol)",
    "muscleGroups": [
      "calves_achilles",
      "ankle_joint"
    ],
    "joints": [
      "ankle"
    ],
    "injuryTags": [
      "achilles_tendinopathy",
      "calf_strain",
      "ankle_sprain"
    ],
    "phase": "intermediate",
    "defaultSetsReps": "3 підходи × 12-15 повторень на прямій і зігнутій нозі",
    "targetArea": "Ікроножний та камбалоподібний м'язи, колагеновий матрикс Ахілла",
    "technique": "Стоячи на краю сходинки подушечками стоп. Піднятися вгору на обох ногах, перенести вагу на травмовану ногу і повільно (за 3-4 сек) опустити п'яту нижче рівня сходинки.",
    "equipment": "Сходинка або степ",
    "precautions": "Виконувати з прямим коліном (литка) та з легким згинанням 30° (камбалоподібний).",
    "source": "Alfredson H. et al. (AJSM 1998) — Achilles Protocol",
    "exerciseType": "strength",
    "nameEn": "Eccentric heel drops",
    "targetAngle": "-20° ексцентрика",
    "keyframes": [
      {
        "phase": 1,
        "title": "Підйом (двома ногами)",
        "cue": "Підйом на носок на краю сходинки, вага розподілена симетрично.",
        "img": "/exercises/calf-eccentric-step-p1.svg"
      },
      {
        "phase": 2,
        "title": "Ексцентрика (-20°)",
        "cue": "Повільне опускання п'яти нижче сходинки (4-5 сек) на одній нозі. Глибоке завантаження ахілла.",
        "img": "/exercises/calf-eccentric-step-p2.svg",
        "angle_badge": "-20° ексцентрика"
      }
    ]
  },
  {
    "id": "ankle-balance-airex",
    "name": "Баланс на одній нозі на нестабільній подушці (Airex Balance)",
    "muscleGroups": [
      "calves_achilles",
      "ankle_joint"
    ],
    "joints": [
      "ankle"
    ],
    "injuryTags": [
      "ankle_sprain",
      "lateral_ligaments",
      "instability"
    ],
    "phase": "early",
    "defaultSetsReps": "3 підходи × 30-45 сек на кожну ногу",
    "targetArea": "Глибока пропріоцепція та малогомілкові м'язи (peroneus longus/brevis)",
    "technique": "Стоячи на пінопластовій подушці Airex на одній нозі, опорне коліно злегка зігнуте, погляд фіксований вперед. Утримувати нейтральну вісь гомілкостопа без завалів.",
    "equipment": "Балансувальна подушка Airex",
    "source": "International Ankle Consortium Consensus (Gribble et al., 2016)",
    "exerciseType": "balance",
    "targetAngle": "Пропріоцепція",
    "keyframes": [
      {
        "phase": 1,
        "title": "Вихідна стійка на BOSU",
        "cue": "Стопа по центру півсфери, коліно пружне, погляд зафіксований перед собою.",
        "img": "/exercises/ankle-balance-y-p1.svg"
      },
      {
        "phase": 2,
        "title": "Утримання рівноваги",
        "cue": "Швидка реакція стабілізаторів гомілкостопу на коливання платформи.",
        "img": "/exercises/ankle-balance-y-p2.svg",
        "angle_badge": "Пропріоцепція"
      }
    ]
  },
  {
    "id": "ankle-star-excursion",
    "name": "Дотягування ногою по зірці / Y-Balance тренування",
    "muscleGroups": [
      "ankle_joint",
      "quadriceps",
      "glutes_hips"
    ],
    "joints": [
      "ankle",
      "knee",
      "hip"
    ],
    "injuryTags": [
      "ankle_sprain",
      "instability",
      "fifa_rtp_clearance"
    ],
    "phase": "late_dynamic",
    "defaultSetsReps": "3 кола по 6 дотягувань у 3 напрямках",
    "targetArea": "Динамічний контроль гомілкостопа при максимальній амплітуді",
    "technique": "Опорна нога фіксована у центрі, вільною ногою плавно тягнутися носком у напрямках: передній, задньо-медіальний та задньо-латеральний, не переносячи вагу на вільну ногу.",
    "equipment": "Маркери / конуси",
    "source": "SEBT / Y-Balance Test Consensus Protocol",
    "exerciseType": "balance",
    "targetAngle": "Пропріоцепція",
    "keyframes": [
      {
        "phase": 1,
        "title": "Вихідна стійка рівноваги",
        "cue": "Рівна постава, опора на всю площину стопи, коліно розблоковане.",
        "img": "/exercises/ankle-balance-y-p1.svg"
      },
      {
        "phase": 2,
        "title": "Утримання балансу",
        "cue": "Контроль вертикальної осі тіла та стабільності гомілкостопу при зміщенні сенсорних сигналів.",
        "img": "/exercises/ankle-balance-y-p2.svg",
        "angle_badge": "Пропріоцепція"
      }
    ]
  },
  {
    "id": "ankle-wb-lunge-mobilization",
    "name": "Мобілізація тильного згинання стопи (WB Dorsiflexion Lunge)",
    "muscleGroups": [
      "ankle_joint",
      "calves_achilles"
    ],
    "joints": [
      "ankle"
    ],
    "injuryTags": [
      "ankle_sprain",
      "limited_dorsiflexion",
      "syndesmosis"
    ],
    "phase": "early",
    "defaultSetsReps": "2 підходи × 15 циклічних повторень",
    "targetArea": "Таранно-гомілковий суглоб (Dorsiflexion ROM)",
    "technique": "Випад перед стіною, пальці стопи за 10-12 см від стіни. Згинати гомілку вперед, намагаючись торкнутися коліном стіни без відриву п'яти від підлоги.",
    "equipment": "Стіна або стійка",
    "source": "Bennell et al., Weight-Bearing Lunge Ankle Consensus",
    "exerciseType": "dynamic",
    "targetAngle": "35° тилкове згинання",
    "keyframes": [
      {
        "phase": 1,
        "title": "Вихідний випад (90°)",
        "cue": "Випад перед стіною, носок на відстані 10 см, коліно вертикально над гомілкостопом.",
        "img": "/exercises/ankle-weightbearing-lunge-p1.svg"
      },
      {
        "phase": 2,
        "title": "Мобільність гомілкостопу (35°)",
        "cue": "Просування коліна вперед до стіни без відриву п'яти від підлоги (дорсифлексія 35°).",
        "img": "/exercises/ankle-weightbearing-lunge-p2.svg",
        "angle_badge": "35° мобільність"
      }
    ]
  },
  {
    "id": "ankle-seated-calf-raise",
    "name": "Підйоми на носки сидячи з обтяженням (Seated Soleus Raise)",
    "muscleGroups": [
      "calves_achilles"
    ],
    "joints": [
      "ankle"
    ],
    "injuryTags": [
      "achilles_tendinopathy",
      "calf_strain"
    ],
    "phase": "intermediate",
    "defaultSetsReps": "4 підходи × 12-15 повторень",
    "targetArea": "Ізольоване тренування камбалоподібного м'яза (Soleus) без участі литкового",
    "technique": "Сидячи, кут у колінах рівно 90°, обтяження на передній частині стегон. Максимальний підйом на носки з 2-секундною паузою у піковій точці скорочення камбалоподібного м'яза.",
    "equipment": "Тренажер для гомілки або обтяжувач (дозування визначає лікар)",
    "source": "Silbernagel et al. (BJSM) — Soleus Tendinopathy Training",
    "exerciseType": "dynamic",
    "targetAngle": "90° коліно",
    "keyframes": [
      {
        "phase": 1,
        "title": "Старт сидячи (90°)",
        "cue": "Сидячи на лаві, коліна зігнуті під 90°, вага або тиск на передній частині стегон.",
        "img": "/exercises/calf-seated-soleus-p1.svg"
      },
      {
        "phase": 2,
        "title": "Підйом на носки",
        "cue": "Потужний підйом п'ят, ізольоване скорочення камбалоподібного м'яза з фіксацією 2 сек.",
        "img": "/exercises/calf-seated-soleus-p2.svg",
        "angle_badge": "90° коліно"
      }
    ]
  },
  {
    "id": "ankle-pogo-jumps",
    "name": "Пружинні стрибки на носках (Pogo Jumps)",
    "muscleGroups": [
      "calves_achilles",
      "ankle_joint"
    ],
    "joints": [
      "ankle",
      "knee"
    ],
    "injuryTags": [
      "achilles_tendinopathy",
      "fifa_rtp_clearance"
    ],
    "phase": "late_dynamic",
    "defaultSetsReps": "3 підходи × 20 швидких відскоків",
    "targetArea": "Жорсткість та реактивна потужність ахіллового сухожилка (Tendon Stiffness)",
    "technique": "Пружні підскоки на передній частині стопи з мінімальним згинанням колін. Контакт із покриттям має бути максимально коротким і звучним, як у пружини.",
    "equipment": "Газон або амортизуюче покриття",
    "source": "International Ankle Consortium Tendon Stiffness Protocol",
    "exerciseType": "plyometric",
    "targetAngle": "Пліометрика",
    "keyframes": [
      {
        "phase": 1,
        "title": "Пружний контакт",
        "cue": "М'яке пружинисте приземлення на передню частину стопи, п'ята злегка піднята.",
        "img": "/exercises/calf-raise-standing-p1.svg"
      },
      {
        "phase": 2,
        "title": "Реактивний відштовх",
        "cue": "Швидкий виштовхувальний рух гомілкостопом за рахунок пружності ахіллового сухожилля.",
        "img": "/exercises/calf-raise-standing-p2.svg",
        "angle_badge": "Пліометрика"
      }
    ]
  },
  {
    "id": "ankle-eversion-band",
    "name": "Еверсія стопи з еспандером (Ankle Eversion against Band)",
    "muscleGroups": [
      "ankle_joint"
    ],
    "joints": [
      "ankle"
    ],
    "injuryTags": [
      "ankle_sprain",
      "peroneal_tendon"
    ],
    "phase": "early",
    "defaultSetsReps": "3 підходи × 15 повторень на кожну ногу",
    "targetArea": "Короткий та довгий малогомілкові м'язи (захист від підвертання стопи)",
    "technique": "Сидячи, гумова стрічка натягнута на зовнішню сторону стопи. Відводити носок назовні проти опору гуми, не обертаючи всією ногою в кульшовому суглобі.",
    "equipment": "Еластична стрічка TheraBand",
    "source": "International Ankle Consortium Lateral Ligament Rehab",
    "exerciseType": "dynamic",
    "targetAngle": "45° згинання",
    "keyframes": [
      {
        "phase": 1,
        "title": "Вихідне положення",
        "cue": "Сидячи з прямою ногою, стрічка петлею на подушечках стопи з помірним натягом.",
        "img": "/exercises/calf-band-flexion-p1.svg"
      },
      {
        "phase": 2,
        "title": "Підошовне згинання",
        "cue": "Натискання носком вперед проти еластичного опору, фіксація в кінцевій точці 2 сек.",
        "img": "/exercises/calf-band-flexion-p2.svg",
        "angle_badge": "45° згинання"
      }
    ]
  },
  {
    "id": "glute-clam-shell-band",
    "name": "«Мушля» з гумовим кільцем (Clam Shell with Band)",
    "muscleGroups": [
      "glutes_hips"
    ],
    "joints": [
      "hip"
    ],
    "injuryTags": [
      "groin_pain",
      "knee_valgus",
      "trochanteric_bursitis"
    ],
    "phase": "early",
    "defaultSetsReps": "3 підходи × 15 повторень на кожен бік",
    "targetArea": "Середній та малий сідничні м'язи (зовнішні ротатори стегна)",
    "technique": "Лежачи на боці, коліна зігнуті під 90°, стопи разом, гумка вище колін. Розводити коліна вгору, не розкриваючи таз назад.",
    "equipment": "Гумове міні-кільце (Mini Band)",
    "source": "Boren et al., Electromyographic Analysis of Gluteal Muscles",
    "exerciseType": "dynamic"
  },
  {
    "id": "glute-single-leg-bridge",
    "name": "Сідничний міст на одній нозі (Single Leg Glute Bridge)",
    "muscleGroups": [
      "glutes_hips",
      "hamstrings",
      "core_lumbar"
    ],
    "joints": [
      "hip"
    ],
    "injuryTags": [
      "hamstring_strain",
      "acl_tear",
      "hip_imbalance"
    ],
    "phase": "intermediate",
    "defaultSetsReps": "3 підходи × 10-12 повторень на кожну ногу",
    "targetArea": "Велика сіднична та біомеханічне розгинання стегна",
    "technique": "Лежачи на спині, одна нога зігнута з опорою на п'яту, друга підтягнута до грудей. Потужним зусиллям сідниці виштовхувати таз угору до однієї лінії стегно-тулуб. Фіксація 2 сек угорі.",
    "equipment": "Власна вага",
    "source": "Contreras et al., Gluteus Maximus Activation in Athletes",
    "exerciseType": "dynamic",
    "targetAngle": "180° нейтраль тазу",
    "keyframes": [
      {
        "phase": 1,
        "title": "Вихідне лежачи (90°)",
        "cue": "Лежачи на спині, коліна зігнуті під 90°, стопи на ширині тазу на підлозі.",
        "img": "/exercises/core-glute-bridge-p1.svg"
      },
      {
        "phase": 2,
        "title": "Фіксація містка (180°)",
        "cue": "Потужний підйом таза в пряму лінію з піковим стисканням сідниць у верхній точці (2-3 сек).",
        "img": "/exercises/core-glute-bridge-p2.svg",
        "angle_badge": "180° нейтраль"
      }
    ]
  },
  {
    "id": "glute-bulgarian-split-squat",
    "name": "Болгарські випади з ногою на лаві (Bulgarian Split Squat)",
    "muscleGroups": [
      "glutes_hips",
      "quadriceps"
    ],
    "joints": [
      "hip",
      "knee"
    ],
    "injuryTags": [
      "acl_tear",
      "hip_imbalance",
      "patellar_pain"
    ],
    "phase": "intermediate",
    "defaultSetsReps": "3 підходи × 8-10 повторень на ногу",
    "targetArea": "Одноопорна сила великої сідничної та передньої поверхні стегна",
    "technique": "Задня нога носком на лаві, передня стоїть у кроці попереду. Опускатися вертикально вниз до торкання заднім коліном підлоги, акцент ваги на п'яті передньої ноги.",
    "equipment": "Лава та гантелі / обтяжувачі (дозування визначає лікар)",
    "source": "Aspetar Lower Extremity Strength Protocol",
    "exerciseType": "strength",
    "targetAngle": "90° переднє коліно",
    "keyframes": [
      {
        "phase": 1,
        "title": "Стопа на лаві",
        "cue": "Задня стопа на лаві (підйомом вниз), таз закритий і дивиться вперед.",
        "img": "/exercises/quad-bulgarian-p1.svg"
      },
      {
        "phase": 2,
        "title": "Спліт-сед (90°)",
        "cue": "Переднє стегно паралельне підлозі (кут 90°), заднє коліно майже торкається підлоги.",
        "img": "/exercises/quad-bulgarian-p2.svg",
        "angle_badge": "90° коліно"
      }
    ]
  },
  {
    "id": "glute-hip-thrust-barbell",
    "name": "Ягідний міст зі штангою від лави (Barbell Hip Thrust)",
    "muscleGroups": [
      "glutes_hips",
      "hamstrings"
    ],
    "joints": [
      "hip"
    ],
    "injuryTags": [
      "hamstring_strain",
      "sprint_power"
    ],
    "phase": "late_dynamic",
    "defaultSetsReps": "4 підходи × 8-10 повторень",
    "targetArea": "Максимальна горизонтальна сила розгинання тазу для футбольного прискорення",
    "technique": "Лопатки на лаві, штанга з м'яким валиком на згині тазу. Потужний підйом тазу вгору до горизонталі, підборіддя притиснуте до грудей, 2 секунди стискання сідниць у верхній точці.",
    "equipment": "Штанга з м'яким валиком (вагу визначає лікар)",
    "source": "Contreras et al., Barbell Hip Thrust Biomechanics",
    "exerciseType": "strength",
    "targetAngle": "180° нейтраль тазу",
    "keyframes": [
      {
        "phase": 1,
        "title": "Вихідне лежачи (90°)",
        "cue": "Лежачи на спині, коліна зігнуті під 90°, стопи на ширині тазу на підлозі.",
        "img": "/exercises/core-glute-bridge-p1.svg"
      },
      {
        "phase": 2,
        "title": "Фіксація містка (180°)",
        "cue": "Потужний підйом таза в пряму лінію з піковим стисканням сідниць у верхній точці (2-3 сек).",
        "img": "/exercises/core-glute-bridge-p2.svg",
        "angle_badge": "180° нейтраль"
      }
    ]
  },
  {
    "id": "core-deadbug",
    "name": "Активація глибокого кора (Dead Bug)",
    "muscleGroups": [
      "core_lumbar"
    ],
    "joints": [
      "spine",
      "hip"
    ],
    "injuryTags": [
      "groin_pain",
      "lumbar_spine",
      "pubalgia"
    ],
    "phase": "early",
    "defaultSetsReps": "3 підходи × 10 діагональних опускань",
    "targetArea": "Поперечний м'яз живота (Transversus abdominis) та стабільність тазу",
    "technique": "Лежачи на спині, руки підняті вгору, коліна зігнуті під 90° у повітрі. Поперек щільно втиснутий у підлогу. Одночасно повільно опускати праву руку і ліву ногу майже до підлоги, контролюючи щоб спина не вигиналася.",
    "equipment": "Килимок",
    "source": "McGill S. — Core Stability & Spine Biomechanics",
    "exerciseType": "functional"
  },
  {
    "id": "core-pallof-press",
    "name": "Жим Паллофа від блоку/гуми (Pallof Press)",
    "muscleGroups": [
      "core_lumbar",
      "glutes_hips"
    ],
    "joints": [
      "spine"
    ],
    "injuryTags": [
      "lumbar_spine",
      "pubalgia",
      "functional_return"
    ],
    "phase": "intermediate",
    "defaultSetsReps": "3 підходи × 12 повторень на кожну сторону",
    "targetArea": "Анти-ротаційна стабілізація тулуба для єдиноборств",
    "technique": "Стоячи боком до точки кріплення гуми/троса, утримувати ручку двома руками біля грудей. Витискати руки вперед перед собою, опираючись скручувальній силі.",
    "equipment": "Еспандер або кросовер",
    "source": "McGill S. — Anti-Rotation Athletic Training",
    "exerciseType": "functional",
    "targetAngle": "Антиротація"
  },
  {
    "id": "core-side-plank-rotation",
    "name": "Бокова планка з ротацією корпусу (Side Plank Reach-Through)",
    "muscleGroups": [
      "core_lumbar",
      "glutes_hips"
    ],
    "joints": [
      "spine",
      "shoulder"
    ],
    "injuryTags": [
      "pubalgia",
      "groin_pain",
      "lumbar_spine"
    ],
    "phase": "intermediate",
    "defaultSetsReps": "3 підходи × 10 скручувань на кожен бік",
    "targetArea": "Косі м'язи живота та передній зубчастий м'яз",
    "technique": "У позиції бічної планки на передпліччі вільна рука закручується під корпус, після чого повертається вгору до стелі з повним контролем лінії тазу.",
    "equipment": "Килимок",
    "source": "Hølmich P. — Athletic Pelvic Core Integration",
    "exerciseType": "functional"
  },
  {
    "id": "core-bird-dog",
    "name": "Діагональне витягування на четвереньках (Bird Dog)",
    "muscleGroups": [
      "core_lumbar",
      "glutes_hips"
    ],
    "joints": [
      "spine",
      "hip",
      "shoulder"
    ],
    "injuryTags": [
      "lumbar_spine",
      "disc_herniation"
    ],
    "phase": "early",
    "defaultSetsReps": "3 підходи × 8 витягувань на діагональ (утримання 4 сек)",
    "targetArea": "Многороздільні м'язи спини (Multifidus) та квадратний м'яз попереку",
    "technique": "Позиція на чотирьох. Одночасне витягування протилежних руки та ноги в одну горизонтальну площину без прогину в попереку.",
    "equipment": "Килимок",
    "source": "McGill S. 'Big Three' Lumbar Stability Protocol",
    "exerciseType": "functional",
    "nameEn": "Bird-dog",
    "targetAngle": "180° нейтраль",
    "keyframes": [
      {
        "phase": 1,
        "title": "Вихідна позиція",
        "cue": "Упор на колінах та передпліччях, спина пряма, живіт підтягнутий.",
        "img": "/exercises/core-plank-p1.svg"
      },
      {
        "phase": 2,
        "title": "Утримання діагоналі (180°)",
        "cue": "Витягування руки та протилежної ноги в єдину пряму лінію без прогину в попереку.",
        "img": "/exercises/core-plank-p2.svg",
        "angle_badge": "180° нейтраль"
      }
    ]
  },
  {
    "id": "core-hollow-body-hold",
    "name": "Статична човник-планка (Hollow Body Hold)",
    "muscleGroups": [
      "core_lumbar"
    ],
    "joints": [
      "spine"
    ],
    "injuryTags": [
      "pubalgia",
      "core_weakness"
    ],
    "phase": "late_dynamic",
    "defaultSetsReps": "4 підходи × 20-30 секунд",
    "targetArea": "Створення цілісного м'язового корсета тулуба для захисту від ударів",
    "technique": "Лежачи на спині, руки витягнуті за головою, стопи разом у 15 см від підлоги. Поперек вдавлений у підлогу, плечі відірвані.",
    "equipment": "Власна вага",
    "source": "Gymnastics & Athletic Foundation Core Protocol",
    "exerciseType": "isometric"
  },
  {
    "id": "shoulder-sleeper-stretch",
    "name": "Мобілізація капсули плеча (Sleeper Stretch & ER Rotations)",
    "muscleGroups": [
      "shoulder_upper"
    ],
    "joints": [
      "shoulder"
    ],
    "injuryTags": [
      "shoulder_dislocation",
      "ac_joint_sprain",
      "rotator_cuff"
    ],
    "phase": "early",
    "defaultSetsReps": "3 підходи × 12 повторень з легким еспандером",
    "targetArea": "М'язи ротаторної манжети плеча (Infraspinatus, Teres minor)",
    "technique": "Лікоть притиснутий до тулуба під кутом 90°. Плавне відведення передпліччя назовні проти опору гумового еспандера без руху плеча вгору.",
    "equipment": "Легка гумова стрічка",
    "source": "Wilk et al., Baseball & Overhead Athlete Shoulder Protocol",
    "exerciseType": "stretch"
  },
  {
    "id": "shoulder-face-pulls",
    "name": "Тяга до обличчя на блоці/гумі (Face Pulls with External Rotation)",
    "muscleGroups": [
      "shoulder_upper"
    ],
    "joints": [
      "shoulder",
      "spine"
    ],
    "injuryTags": [
      "rotator_cuff",
      "shoulder_instability"
    ],
    "phase": "intermediate",
    "defaultSetsReps": "3 підходи × 12-15 повторень",
    "targetArea": "Задня дельта, підостний м'яз та нижня трапеція",
    "technique": "Канатна рукоять тягнеться до рівня очей з одночасним розведенням ліктів та обертанням кистей назад, фіксація лопаток 2 секунди.",
    "equipment": "Кросовер з канатом або гума",
    "source": "American Journal of Sports Medicine Rotator Cuff Guidelines",
    "exerciseType": "strength"
  },
  {
    "id": "shoulder-landmine-press",
    "name": "Жим лендмайн стоячи під кутом (Single Arm Landmine Press)",
    "muscleGroups": [
      "shoulder_upper",
      "core_lumbar"
    ],
    "joints": [
      "shoulder"
    ],
    "injuryTags": [
      "ac_joint_sprain",
      "clavicle_fracture",
      "gk_dive"
    ],
    "phase": "late_dynamic",
    "defaultSetsReps": "3 підходи × 8 повторень на руку",
    "targetArea": "Безпечна сила жиму під кутом 45° без утиску акроміального простору",
    "technique": "Один кінець штанги зафіксований у кутку / лендмайні. Жим однією рукою вперед і вгору з включенням кору та обертанням тазу.",
    "equipment": "Гриф лендмайн",
    "source": "Contreras & Schoenfeld Athletic Press Mechanics",
    "exerciseType": "strength"
  },
  {
    "id": "shoulder-gk-plyo-ball-throw",
    "name": "Пліометричні кидки медбола лежачи для воротаря (GK Plyo Chest Pass)",
    "muscleGroups": [
      "shoulder_upper",
      "core_lumbar"
    ],
    "joints": [
      "shoulder"
    ],
    "injuryTags": [
      "shoulder_instability",
      "fifa_rtp_clearance"
    ],
    "phase": "late_dynamic",
    "defaultSetsReps": "4 підходи × 8 вибухових кидків",
    "targetArea": "Реактивна міцність зв'язкового апарату плеча при контактних падіннях",
    "technique": "Лежачи на спині на кушетці або підлозі, вибуховий викид набивного м'яча вертикально вгору та м'яке поглинання двома руками (вагу м'яча визначає лікар).",
    "equipment": "Медбол / набивний м'яч",
    "source": "English Premier League GK Shoulder RTP Guidelines",
    "exerciseType": "plyometric"
  }
];
