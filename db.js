const Database = require('better-sqlite3');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const dbDir = path.join(__dirname, 'database');
if (!fs.existsSync(dbDir)) {
  fs.mkdirSync(dbDir, { recursive: true });
}

const db = new Database(path.join(dbDir, 'simajar.db'));

db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const derivedKey = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derivedKey}`;
}

const DEFAULT_DEVICE_TYPE_ICONS = {
  Router: {
    color: '#38bdf8',
    svg: `<circle cx="32" cy="32" r="25" fill="#ffffff"/>
<g transform="translate(4, 4) scale(1.555)">
  <path fill="#4799f0" d="M18,1.67a16,16,0,1,0,16,16A16,16,0,0,0,18,1.67ZM13.86,9.92a.8.8,0,0,1,1.13,0l2.21,2.19V5.93a.8.8,0,0,1,1.6,0v6.18L21,9.92a.8.8,0,1,1,1.13,1.14L18,15.15l-4.14-4.1A.8.8,0,0,1,13.86,9.92ZM10.32,21.74a.8.8,0,0,1-1.13,0L5,17.67l4.19-4.09a.8.8,0,1,1,1.12,1.14l-2.2,2.14h6.27a.8.8,0,0,1,0,1.6H8.11l2.2,2.15A.8.8,0,0,1,10.32,21.74Zm11.82,3.67a.8.8,0,0,1-1.13,0L18.8,23.23V29.4a.8.8,0,0,1-1.6,0V23.23L15,25.42a.8.8,0,1,1-1.13-1.14L18,20.18l4.14,4.1A.8.8,0,0,1,22.14,25.41Zm4.67-3.66a.8.8,0,1,1-1.12-1.14l2.2-2.15H21.63a.8.8,0,0,1,0-1.6h6.27l-2.2-2.14a.8.8,0,1,1,1.12-1.14L31,17.67Z"/>
</g>`
  },
  Switch: {
    color: '#34d399',
    svg: `<g transform="translate(4, 11) scale(0.0413)">
  <path d="M0 389.700161h1353.843886v242.365139H0z" fill="#43ad5d"/>
  <path d="M711.710196 249.301199c-19.198737-11.087447-48.289414-12.293043-64.920585-2.693674L11.223644 613.552592c-16.626126 9.599369-14.537772 26.397002 4.660965 37.48445l626.244037 361.557718c19.203781 11.087447 48.294458 12.293043 64.920585 2.693674l635.565967-366.945067c16.631171-9.599369 14.542816-26.397002-4.660965-37.484449L711.710196 249.301199z" fill="#43ad5d"/>
  <path d="M711.710196 9.170701c-19.198737-11.082403-48.289414-12.293043-64.920585-2.68863L11.223644 373.427138c-16.626126 9.599369-14.537772 26.391958 4.660965 37.479405l626.244037 361.562763c19.203781 11.087447 48.294458 12.293043 64.920585 2.693674l635.565967-366.945067c16.631171-9.604413 14.542816-26.397002-4.660965-37.48445L711.710196 9.170701z" fill="#5cc45a"/>
  <path d="M296.203321 413.751548l-60.274753 34.800863 12.424196-99.908088 173.04085-7.173044-60.274753 34.800864 187.139765 108.0446-64.915541 37.479405L296.203321 413.751548zM533.21642 276.913886l-60.274752 34.800864 12.424196-99.908089 173.040849-7.173043-60.274752 34.800863 187.139765 108.0446-64.915541 37.474361-187.139765-108.039556z" fill="#FFFFFF"/>
  <path d="M1057.640566 367.888459l60.274752-34.800864-12.424195 99.908089-173.045895 7.173043 60.279797-34.800863-187.139764-108.0446 64.91554-37.479405 187.139765 108.0446zM820.622422 504.731164l60.279797-34.800863-12.424196 99.908089-173.045894 7.173043 60.279797-34.805908-187.139765-108.039556 64.91554-37.479405 187.134721 108.0446z" fill="#FFFFFF"/>
</g>`
  },
  'Access Point': {
    color: '#263c97',
    svg: `<g transform="translate(4, 4) scale(0.1093)" fill="#263c97" stroke="#263c97" stroke-width="8.704">
  <path d="M256,0C114.609,0,0,114.609,0,256s114.609,256,256,256s256-114.609,256-256S397.391,0,256,0z M256,472 c-119.297,0-216-96.703-216-216S136.703,40,256,40s216,96.703,216,216S375.297,472,256,472z"/>
  <path d="M256,336.156c-8.828,0-16,7.141-16,15.984s7.172,16.016,16,16.016s16-7.172,16-16.016S264.828,336.156,256,336.156z"/>
  <path d="M256,272.031c-23.125,0-43.562,10.625-57.359,27.047l14.547,19.391c9.297-13.734,24.984-22.75,42.812-22.75 s33.516,9.016,42.797,22.75l14.578-19.391C299.547,282.656,279.125,272.031,256,272.031z"/>
  <path d="M163.031,245.828l14.375,19.078c19.906-20.5,47.734-33.281,78.594-33.281c30.844,0,58.641,12.781,78.609,33.281 l14.328-19.094c-24.031-23.406-56.781-37.875-92.938-37.875C219.812,207.938,187.062,222.406,163.031,245.828z"/>
  <path d="M128,193.594l15.562,20.75c29.562-27.422,68.984-44.328,112.438-44.328s82.875,16.906,112.406,44.328L384,193.562 c-33.922-30.594-78.734-49.391-128-49.391C206.719,144.172,161.938,162.969,128,193.594z"/>
</g>`
  },
  'Home Router': {
    color: '#fbbf24',
    svg: `<g transform="translate(4, 4) scale(0.1112)">
  <polygon fill="#FACC15" points="435.459,7.393 443.852,208.836 410.279,208.836 418.672,7.393"/>
  <polygon fill="#FACC15" points="401.885,317.951 452.246,317.951 452.246,208.836 401.885,208.836"/>
  <polygon fill="#FACC15" points="82.934,7.393 91.328,208.836 57.754,208.836 66.148,7.393"/>
  <polygon fill="#FACC15" points="49.361,317.951 99.721,317.951 99.721,208.836 49.361,208.836"/>
  <rect x="8" y="312" width="496" height="162" rx="34" fill="#334155" stroke="#FACC15" stroke-width="22"/>
  <circle fill="#38BDF8" cx="256" cy="393" r="42"/>
  <circle fill="#34D399" cx="128" cy="393" r="20"/>
  <circle fill="#34D399" cx="384" cy="393" r="20"/>
</g>`
  },
  Firewall: {
    color: '#f87171',
    svg: `<g transform="translate(4, 4) scale(0.1093)">
  <g>
    <g>
      <path fill="#DD2645" d="M112.06,215.486c11.732,0,21.326-9.595,21.326-21.324v-38.384c0-11.73-9.594-21.324-21.326-21.324 H32.093c-11.73,0.001-21.324,9.595-21.324,21.325v38.384c0,11.729,9.594,21.324,21.324,21.324h79.966V215.486z"/>
      <path fill="#DD2645" d="M133.385,194.163c0,11.729,9.594,21.324,21.324,21.324l32.03-0.002 c13.506-21.198,29.826-41.833,46.552-61.363c4.424-5.167,9.775-11.855,14.864-19.666h-93.446c-11.73,0-21.324,9.594-21.324,21.324 V194.163z"/>
      <path fill="#DD2645" d="M306.56,167.653c-3.624,19.21-6.221,34.927-7.964,47.833h58.695 c11.729,0,21.324-9.595,21.324-21.324v-38.384c0-11.73-9.595-21.324-21.324-21.324h-48.613 C309.395,144.492,308.847,155.544,306.56,167.653z"/>
      <path fill="#DD2645" d="M378.615,155.779v38.384c0,11.729,9.594,21.324,21.324,21.324h79.966 c11.732,0,21.326-9.595,21.326-21.324v-38.384c0-11.73-9.594-21.324-21.326-21.324h-79.966 C388.209,134.455,378.615,144.049,378.615,155.779z"/>
      <path fill="#DD2645" d="M479.904,215.486h-79.966h-42.647h-58.695c-5.555,41.161-2.434,53.783,3.625,60.209 c0,0,4.338-34.888,47.011-48.957c0,0-3.716,39.366,11.177,69.779h39.528h79.966c11.73,0,21.326-9.595,21.326-21.324v-38.381 C501.23,225.081,491.635,215.486,479.904,215.486z"/>
      <path fill="#DD2645" d="M153.999,296.53c3.373-27.175,15.857-54.549,32.744-81.044h-32.035h-42.649H32.093 c-11.73,0-21.324,9.595-21.324,21.326v38.382c0,11.729,9.594,21.324,21.324,21.324h79.966c11.732,0,21.326,9.596,21.326,21.324 C133.385,306.35,142.593,296.91,153.999,296.53z"/>
      <path fill="#DD2645" d="M133.385,356.225V317.84c0-11.727-9.594-21.324-21.326-21.324H32.093 c-11.73,0-21.324,9.596-21.324,21.324v38.384c0,11.729,9.594,21.326,21.324,21.326h79.966 C123.79,377.55,133.385,367.953,133.385,356.225z"/>
      <path fill="#DD2645" d="M133.385,317.84v38.384c0,11.729,9.594,21.326,21.324,21.326H176.8 c-20.266-26.059-26.226-53.439-22.8-81.021C142.593,296.91,133.385,306.35,133.385,317.84z"/>
      <path fill="#DD2645" d="M378.615,317.84v38.384c0,11.729,9.594,21.326,21.324,21.326h79.966 c11.732,0,21.326-9.597,21.326-21.326V317.84c0-11.727-9.594-21.324-21.326-21.324h-79.966 C388.209,296.517,378.615,306.113,378.615,317.84z"/>
      <path fill="#DD2645" d="M479.904,377.55h-79.966h-37.871c-15.345,21.892-46.985,43.567-106.067,59.706 c0,11.731,9.594,21.326,21.324,21.326h202.581c11.732,0,21.326-9.595,21.326-21.326v-38.382 C501.23,387.145,491.635,377.55,479.904,377.55z"/>
      <path fill="#DD2645" d="M255.997,437.256c-37.357-18.66-62.903-38.755-79.198-59.706h-22.091h-42.649H32.093 c-11.73,0-21.324,9.592-21.324,21.324v38.382c0,11.731,9.594,21.326,21.324,21.326h202.581 C246.406,458.582,255.999,448.987,255.997,437.256z"/>
    </g>
    <path fill="#EDA23F" d="M176.799,377.55c16.295,20.951,41.842,41.046,79.2,59.706 c59.082-16.139,90.722-37.813,106.069-59.706c19.971-28.491,12.35-57.346,1.717-74.847c-1.219-2.009-2.344-4.073-3.376-6.186 c-14.893-30.412-11.177-69.779-11.177-69.779c-42.673,14.069-47.011,48.957-47.011,48.957c-6.059-6.425-9.18-19.048-3.625-60.209 c1.743-12.907,4.339-28.623,7.964-47.833c2.286-12.109,2.836-23.161,2.111-33.197c-4.033-56.671-48.4-81.037-48.4-81.037 c13.761,30.059,1.772,59.729-12.117,81.036c-5.089,7.811-10.438,14.499-14.864,19.666c-16.725,19.529-33.047,40.165-46.547,61.364 c-16.888,26.495-29.371,53.868-32.744,81.044C150.574,324.112,156.533,351.491,176.799,377.55z"/>
  </g>
  <g>
    <path fill="#000003" d="M512,155.779c0-17.696-14.397-32.093-32.096-32.093h-79.966c-8.18,0-15.649,3.08-21.324,8.136 c-5.674-5.055-13.144-8.136-21.324-8.136h-39.043c-3.382-21.65-12.056-38.165-20.431-49.665 c-14.716-20.21-31.649-29.649-32.363-30.041c-4.071-2.236-9.117-1.61-12.517,1.552c-3.401,3.162-4.393,8.147-2.46,12.37 c8.969,19.594,6.171,41.644-8.264,65.783h-87.506c-8.18,0-15.649,3.08-21.324,8.136c-5.675-5.055-13.145-8.136-21.326-8.136H32.093 C14.397,123.685,0,138.082,0,155.779v38.384c0,8.18,3.08,15.65,8.137,21.324C3.08,221.161,0,228.631,0,236.811v38.382 c0,8.18,3.08,15.65,8.136,21.324C3.08,302.19,0,309.661,0,317.84v38.384c0,8.18,3.08,15.651,8.137,21.325 C3.08,383.224,0,390.694,0,398.874v38.382c0,17.697,14.397,32.096,32.093,32.096h202.581c7.929,0,15.427-2.881,21.319-8.142 c5.676,5.059,13.148,8.142,21.33,8.142h202.581c17.698,0,32.096-14.398,32.096-32.096v-38.382c0-8.18-3.08-15.65-8.137-21.324 c5.055-5.675,8.137-13.145,8.137-21.325v-38.384c0-8.18-3.08-15.65-8.137-21.324c5.055-5.674,8.137-13.144,8.137-21.324v-38.383 c0-8.18-3.08-15.651-8.137-21.325c5.055-5.674,8.137-13.145,8.137-21.324v-38.384H512z M399.938,145.225h79.966 c5.82,0,10.556,4.733,10.556,10.554v38.384c0,5.819-4.734,10.553-10.556,10.553h-79.966c-5.819,0-10.554-4.733-10.554-10.553 v-38.384C389.385,149.959,394.118,145.225,399.938,145.225z M490.46,236.811v38.382c0,5.819-4.734,10.554-10.556,10.554h-79.966 h-32.494c-10.24-26.231-7.521-57.645-7.488-57.996c0.047-0.501,0.052-0.999,0.029-1.495h39.953h79.966 C485.724,226.256,490.46,230.991,490.46,236.811z M490.46,317.84v38.384c0,5.82-4.734,10.556-10.556,10.556h-79.966 c-5.819,0-10.554-4.734-10.554-10.556V317.84c0-5.819,4.734-10.554,10.554-10.554h79.966 C485.724,307.287,490.46,312.021,490.46,317.84z M308.142,226.256h16.816c-7.688,4.867-13.633,10.383-18.217,15.902 C307.002,237.474,307.474,232.16,308.142,226.256z M367.845,155.779v38.384c0,5.819-4.734,10.554-10.554,10.554h-46.224 c1.604-10.411,3.623-22.077,6.075-35.066c1.631-8.638,2.425-16.775,2.558-24.425h37.59 C363.11,145.225,367.845,149.959,367.845,155.779z M277.075,82.454c13.315,16.357,26.403,43.462,18.902,83.201 c-3.648,19.321-6.3,35.324-8.087,48.672c-0.002,0.024-0.006,0.046-0.01,0.07c-5.959,44.552-2.241,59.407,6.504,68.686 c2.861,3.036,7.211,4.194,11.178,2.897c3.966-1.297,6.818-4.718,7.334-8.858c0.14-0.977,3.216-20.543,25.22-33.635 c0.437,15.186,2.929,37.595,12.362,57.202c0.173,0.412,0.38,0.807,0.601,1.192c1.087,2.177,2.234,4.328,3.503,6.417 c4.652,7.655,14.493,27.918,5.424,50.689c-11.055,27.756-46.59,50.803-102.872,66.774c-53.302-27.365-84.061-59.708-91.438-96.167 c-7.166-35.414,7.643-72.913,29.763-107.796c0.288-0.396,0.555-0.807,0.785-1.241c13.537-21.147,29.708-41.307,45.226-59.429 c6.023-7.032,11.12-13.83,15.419-20.392c0.204-0.281,0.391-0.571,0.565-0.871C271.651,117.911,276.824,98.659,277.075,82.454z M21.54,356.225V317.84c0-5.819,4.734-10.554,10.554-10.554h79.966c5.82,0,10.556,4.734,10.556,10.554v38.384 c0,5.82-4.734,10.556-10.556,10.556H32.093C26.274,366.78,21.54,362.046,21.54,356.225z M21.54,275.193v-38.382 c0-5.82,4.734-10.556,10.554-10.556h79.966h42.649h13.084c-10.698,19.25-18.975,39.251-22.92,59.491H112.06H32.093 C26.274,285.747,21.54,281.013,21.54,275.193z M144.155,356.225v-24.647c0.138,0.763,0.275,1.525,0.429,2.288 c2.3,11.366,6.407,22.362,12.241,32.915h-2.117C148.889,366.78,144.155,362.046,144.155,356.225z M154.709,145.225H226.7 c-0.527,0.63-1.048,1.259-1.589,1.891c-15.055,17.58-30.662,37.012-44.214,57.6H154.71c-5.819,0-10.554-4.733-10.554-10.553 v-38.384C144.155,149.959,148.889,145.225,154.709,145.225z M21.54,155.779c0-5.819,4.734-10.553,10.554-10.553h79.966 c5.82,0,10.556,4.733,10.556,10.553v38.384c0,5.819-4.734,10.554-10.556,10.554H32.093c-5.819,0-10.554-4.733-10.554-10.554 V155.779z M234.674,447.812H32.093c-5.819,0-10.554-4.734-10.554-10.556v-38.382c0-5.819,4.734-10.554,10.554-10.554h79.966h42.649 h16.972c1.552,1.857,3.148,3.701,4.822,5.522c16.298,17.735,38.838,34.231,67.043,49.113 C241.665,445.872,238.395,447.812,234.674,447.812z M490.46,437.256c0,5.82-4.734,10.556-10.556,10.556H277.323 c-3.004,0-5.711-1.268-7.635-3.288c46.48-14.005,79.223-32.839,97.789-56.203h32.461h79.966c5.82,0,10.556,4.734,10.556,10.554 L490.46,437.256L490.46,437.256z"/>
    <path fill="#000003" d="M231.353,225.196c-4.968-3.277-11.646-1.907-14.922,3.057l-0.457,0.693 c-3.242,4.987-1.826,11.657,3.161,14.899c1.814,1.178,3.847,1.742,5.859,1.742c3.525,0,6.978-1.728,9.041-4.901l0.373-0.565 C237.685,235.153,236.317,228.473,231.353,225.196z"/>
    <path fill="#000003" d="M206.559,313.374c-0.579-13.17,3.67-29.015,12.632-47.098c2.641-5.329,0.462-11.791-4.867-14.432 c-5.328-2.642-11.791-0.461-14.432,4.868c-10.597,21.381-15.594,40.762-14.852,57.609c0.913,20.79,11.189,40.456,30.54,58.453 c2.074,1.93,4.705,2.883,7.332,2.883c2.887,0,5.766-1.155,7.889-3.436c4.051-4.355,3.803-11.171-0.554-15.221 C215.186,342.991,207.215,328.313,206.559,313.374z"/>
  </g>
</g>`
  },
  Modem: {
    color: '#2d717b',
    svg: `<g transform="translate(4, 4) scale(0.1127)">
    <path fill="#5C605F" d="M180,362.8c3.2,8,2.4,16-2.4,17.6l-23.2,8.8c-4,1.6-10.4-3.2-13.6-11.2l-88-252.8 c-3.2-8-2.4-16,2.4-17.6l8-3.2c4-1.6,10.4,3.2,13.6,11.2L180,362.8z"/>
    <path fill="#5C605F" d="M292.8,362.8c-3.2,8-2.4,16,2.4,17.6l23.2,8.8c4,1.6,10.4-3.2,13.6-11.2l88.8-252 c3.2-8,2.4-16-2.4-17.6l-8-3.2c-4-1.6-10.4,3.2-13.6,11.2L292.8,362.8z"/>
    <path fill="#5C605F" d="M256.8,322c0,8.8-4,14.4-8,14.4H224c-4.8,0-8-6.4-8-14.4l8-266.4c0-8.8,4-15.2,8-15.2h8 c4.8,0,8,6.4,8,14.4L256.8,322z"/>
    <path fill="#AFBCB8" d="M496,440.4c0,8.8-7.2,16-16.8,16H16.8c-9.6,0-16.8-6.4-16.8-16V338.8c0-9.6,7.2-18.4,16.8-18.4H480 c8.8,0,16.8,8.8,16.8,18.4v101.6H496z"/>
    <rect y="352.4" fill="#363F3E" width="496" height="72"/>
    <circle fill="#FF48A4" cx="69.6" cy="390" r="11.2"/>
    <circle fill="#4AFFA8" cx="120.8" cy="390" r="11.2"/>
    <circle fill="#E8C018" cx="171.2" cy="390" r="11.2"/></g>`
  },
  CCTV: {
    color: '#94a3b8',
    svg: `<g transform="translate(4, 4) scale(0.1093)">
  <path fill="#5B5D6E" d="M45.244,210.183v27.49C45.244,354.07,139.602,448.43,256,448.43s210.756-94.359,210.756-210.756 v-27.49H45.244z"/>
  <circle fill="#464655" cx="256" cy="338.47" r="64.143"/>
  <circle fill="#5B5D6E" cx="256" cy="338.47" r="27.49"/>
  <circle fill="#FFFFFF" cx="276.617" cy="317.852" r="16.036"/>
  <path fill="#D5DCED" d="M485.083,63.57H26.917c-10.121,0-18.327,8.205-18.327,18.327v102.369 c0,4.86,1.931,9.522,5.369,12.958l31.285,31.286h421.512l31.285-31.286c3.437-3.436,5.369-8.098,5.369-12.958V81.897 C503.409,71.775,495.204,63.57,485.083,63.57z"/>
</g>`
  },
  VOIP: {
    color: '#f59e0b',
    svg: `<rect x="8" y="8" width="48" height="48" rx="10" fill="#d97706"/>
<path fill="#ffffff" d="M22 25c5.5-4.5 14.5-4.5 20 0l2.5 2.5c.7.7.7 1.8 0 2.5l-3.5 3.5c-.7.7-1.8.7-2.5 0l-3-3v-3.2c-2.2-.8-4.8-.8-7 0v3.2l-3 3c-.7.7-1.8.7-2.5 0l-3.5-3.5c-.7-.7-.7-1.8 0-2.5L22 25z"/>
<rect x="14" y="39" width="36" height="10" rx="3" fill="#fffbeb"/>
<circle cx="21" cy="44" r="2.2" fill="#d97706"/>
<circle cx="29" cy="44" r="2.2" fill="#d97706"/>
<circle cx="37" cy="44" r="2.2" fill="#d97706"/>`
  },
  NVR: {
    color: '#fb7185',
    svg: `<g transform="translate(4, 4) scale(1.0769)">
  <path style="fill:#38454F;" d="M50.594,45H1.406C0.63,45,0,44.37,0,43.594V32.406C0,31.63,0.63,31,1.406,31h49.187 C51.37,31,52,31.63,52,32.406v11.187C52,44.37,51.37,45,50.594,45z"/>
  <path style="fill:#28384C;" d="M6,49L6,49c-1.657,0-3-1.343-3-3v-1h6v1C9,47.657,7.657,49,6,49z"/>
  <path style="fill:#28384C;" d="M46,49L46,49c-1.657,0-3-1.343-3-3v-1h6v1C49,47.657,47.657,49,46,49z"/>
  <circle style="fill:#546A79;" cx="48" cy="36" r="1"/>
  <circle style="fill:#546A79;" cx="44" cy="36" r="1"/>
  <circle style="fill:#546A79;" cx="46" cy="40" r="1"/>
  <circle style="fill:#546A79;" cx="42" cy="40" r="1"/>
  <circle style="fill:#546A79;" cx="40" cy="36" r="1"/>
  <circle style="fill:#546A79;" cx="38" cy="40" r="1"/>
  <circle style="fill:#546A79;" cx="36" cy="36" r="1"/>
  <circle style="fill:#546A79;" cx="34" cy="40" r="1"/>
  <circle style="fill:#546A79;" cx="32" cy="36" r="1"/>
  <circle style="fill:#546A79;" cx="30" cy="40" r="1"/>
  <path style="fill:#546A79;" d="M50.594,31H1.406C0.63,31,0,30.37,0,29.594V18.406C0,17.63,0.63,17,1.406,17h49.187 C51.37,17,52,17.63,52,18.406v11.187C52,30.37,51.37,31,50.594,31z"/>
  <path style="fill:#38454F;" d="M50.594,17H1.406C0.63,17,0,16.37,0,15.594V4.406C0,3.63,0.63,3,1.406,3h49.187 C51.37,3,52,3.63,52,4.406v11.187C52,16.37,51.37,17,50.594,17z"/>
  <circle style="fill:#38454F;" cx="48" cy="22" r="1"/>
  <circle style="fill:#38454F;" cx="44" cy="22" r="1"/>
  <circle style="fill:#38454F;" cx="46" cy="26" r="1"/>
  <circle style="fill:#38454F;" cx="42" cy="26" r="1"/>
  <circle style="fill:#38454F;" cx="40" cy="22" r="1"/>
  <circle style="fill:#38454F;" cx="38" cy="26" r="1"/>
  <circle style="fill:#38454F;" cx="36" cy="22" r="1"/>
  <circle style="fill:#38454F;" cx="34" cy="26" r="1"/>
  <circle style="fill:#38454F;" cx="32" cy="22" r="1"/>
  <circle style="fill:#38454F;" cx="30" cy="26" r="1"/>
  <circle style="fill:#546A79;" cx="48" cy="8" r="1"/>
  <circle style="fill:#546A79;" cx="44" cy="8" r="1"/>
  <circle style="fill:#546A79;" cx="46" cy="12" r="1"/>
  <circle style="fill:#546A79;" cx="42" cy="12" r="1"/>
  <circle style="fill:#546A79;" cx="40" cy="8" r="1"/>
  <circle style="fill:#546A79;" cx="38" cy="12" r="1"/>
  <circle style="fill:#546A79;" cx="36" cy="8" r="1"/>
  <circle style="fill:#546A79;" cx="34" cy="12" r="1"/>
  <circle style="fill:#546A79;" cx="32" cy="8" r="1"/>
  <circle style="fill:#546A79;" cx="30" cy="12" r="1"/>
  <circle style="fill:#283238;" cx="8" cy="10" r="3"/>
  <circle style="fill:#81EA1C;" cx="8" cy="10" r="2"/>
  <circle style="fill:#283238;" cx="8" cy="24" r="3"/>
  <circle style="fill:#81EA1C;" cx="8" cy="24" r="2"/>
  <circle style="fill:#283238;" cx="8" cy="38" r="3"/>
  <circle style="fill:#81EA1C;" cx="8" cy="38" r="2"/>
</g>`
  },
  DVR: {
    color: '#fb7185',
    svg: `<g transform="translate(4, 4) scale(1.0769)">
  <path style="fill:#38454F;" d="M50.594,45H1.406C0.63,45,0,44.37,0,43.594V32.406C0,31.63,0.63,31,1.406,31h49.187 C51.37,31,52,31.63,52,32.406v11.187C52,44.37,51.37,45,50.594,45z"/>
  <path style="fill:#28384C;" d="M6,49L6,49c-1.657,0-3-1.343-3-3v-1h6v1C9,47.657,7.657,49,6,49z"/>
  <path style="fill:#28384C;" d="M46,49L46,49c-1.657,0-3-1.343-3-3v-1h6v1C49,47.657,47.657,49,46,49z"/>
  <circle style="fill:#546A79;" cx="48" cy="36" r="1"/>
  <circle style="fill:#546A79;" cx="44" cy="36" r="1"/>
  <circle style="fill:#546A79;" cx="46" cy="40" r="1"/>
  <circle style="fill:#546A79;" cx="42" cy="40" r="1"/>
  <circle style="fill:#546A79;" cx="40" cy="36" r="1"/>
  <circle style="fill:#546A79;" cx="38" cy="40" r="1"/>
  <circle style="fill:#546A79;" cx="36" cy="36" r="1"/>
  <circle style="fill:#546A79;" cx="34" cy="40" r="1"/>
  <circle style="fill:#546A79;" cx="32" cy="36" r="1"/>
  <circle style="fill:#546A79;" cx="30" cy="40" r="1"/>
  <path style="fill:#546A79;" d="M50.594,31H1.406C0.63,31,0,30.37,0,29.594V18.406C0,17.63,0.63,17,1.406,17h49.187 C51.37,17,52,17.63,52,18.406v11.187C52,30.37,51.37,31,50.594,31z"/>
  <path style="fill:#38454F;" d="M50.594,17H1.406C0.63,17,0,16.37,0,15.594V4.406C0,3.63,0.63,3,1.406,3h49.187 C51.37,3,52,3.63,52,4.406v11.187C52,16.37,51.37,17,50.594,17z"/>
  <circle style="fill:#38454F;" cx="48" cy="22" r="1"/>
  <circle style="fill:#38454F;" cx="44" cy="22" r="1"/>
  <circle style="fill:#38454F;" cx="46" cy="26" r="1"/>
  <circle style="fill:#38454F;" cx="42" cy="26" r="1"/>
  <circle style="fill:#38454F;" cx="40" cy="22" r="1"/>
  <circle style="fill:#38454F;" cx="38" cy="26" r="1"/>
  <circle style="fill:#38454F;" cx="36" cy="22" r="1"/>
  <circle style="fill:#38454F;" cx="34" cy="26" r="1"/>
  <circle style="fill:#38454F;" cx="32" cy="22" r="1"/>
  <circle style="fill:#38454F;" cx="30" cy="26" r="1"/>
  <circle style="fill:#546A79;" cx="48" cy="8" r="1"/>
  <circle style="fill:#546A79;" cx="44" cy="8" r="1"/>
  <circle style="fill:#546A79;" cx="46" cy="12" r="1"/>
  <circle style="fill:#546A79;" cx="42" cy="12" r="1"/>
  <circle style="fill:#546A79;" cx="40" cy="8" r="1"/>
  <circle style="fill:#546A79;" cx="38" cy="12" r="1"/>
  <circle style="fill:#546A79;" cx="36" cy="8" r="1"/>
  <circle style="fill:#546A79;" cx="34" cy="12" r="1"/>
  <circle style="fill:#546A79;" cx="32" cy="8" r="1"/>
  <circle style="fill:#546A79;" cx="30" cy="12" r="1"/>
  <circle style="fill:#283238;" cx="8" cy="10" r="3"/>
  <circle style="fill:#81EA1C;" cx="8" cy="10" r="2"/>
  <circle style="fill:#283238;" cx="8" cy="24" r="3"/>
  <circle style="fill:#81EA1C;" cx="8" cy="24" r="2"/>
  <circle style="fill:#283238;" cx="8" cy="38" r="3"/>
  <circle style="fill:#81EA1C;" cx="8" cy="38" r="2"/>
</g>`
  },
  Server: {
    color: '#fbbf24',
    svg: `<rect x="8" y="8" width="48" height="48" rx="8" fill="#b45309" stroke="#fcd34d" stroke-width="3"/>
<rect x="14" y="15" width="36" height="9" rx="2" fill="#1e293b"/>
<circle cx="19" cy="19.5" r="2" fill="#34d399"/>
<rect x="14" y="28" width="36" height="9" rx="2" fill="#1e293b"/>
<circle cx="19" cy="32.5" r="2" fill="#34d399"/>
<rect x="14" y="41" width="36" height="9" rx="2" fill="#1e293b"/>
<circle cx="19" cy="45.5" r="2" fill="#38bdf8"/>`
  }
};

db.exec(`
  -- 0. Global Application Settings (Zero-Hardcode Configuration)
  CREATE TABLE IF NOT EXISTS app_settings (
    setting_key TEXT PRIMARY KEY,
    setting_value TEXT NOT NULL,
    description TEXT,
    updated_at DATETIME DEFAULT (datetime('now', '+7 hours'))
  );

  -- 1. Branches Table
  CREATE TABLE IF NOT EXISTS branches (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    branch_code TEXT NOT NULL UNIQUE,
    branch_name TEXT NOT NULL,
    address TEXT,
    created_at DATETIME DEFAULT (datetime('now', '+7 hours'))
  );

  -- 2. Master Device Types Table
  CREATE TABLE IF NOT EXISTS device_types (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    type_name TEXT NOT NULL UNIQUE,
    is_switch INTEGER DEFAULT 0,
    topology_accent_color TEXT DEFAULT '#64748b',
    topology_icon_svg TEXT,
    created_at DATETIME DEFAULT (datetime('now', '+7 hours'))
  );

  -- 3. Master Brands / Manufactures Table
  CREATE TABLE IF NOT EXISTS brands (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    brand_name TEXT NOT NULL UNIQUE,
    created_at DATETIME DEFAULT (datetime('now', '+7 hours'))
  );

  -- 4. Master Device Models Table
  CREATE TABLE IF NOT EXISTS device_models (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    brand_id INTEGER NOT NULL,
    device_type_id INTEGER,
    model_name TEXT NOT NULL,
    created_at DATETIME DEFAULT (datetime('now', '+7 hours')),
    UNIQUE(brand_id, model_name),
    FOREIGN KEY (brand_id) REFERENCES brands(id) ON DELETE CASCADE,
    FOREIGN KEY (device_type_id) REFERENCES device_types(id) ON DELETE SET NULL
  );

  -- 5. Master Assets Table (Single Source of Truth)
  CREATE TABLE IF NOT EXISTS assets (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    asset_code TEXT NOT NULL UNIQUE,
    branch_id INTEGER NOT NULL,
    device_type_id INTEGER NOT NULL,
    brand_id INTEGER,
    model_id INTEGER,
    serial_number TEXT UNIQUE,
    mac_address TEXT,
    status TEXT NOT NULL DEFAULT 'spare',       -- 'spare' | 'active' | 'maintenance' | 'broken' | 'disposed'
    condition TEXT NOT NULL DEFAULT 'good',     -- 'good' | 'fair' | 'damaged'
    purchase_date DATE,
    warranty_end DATE,
    vendor_name TEXT,
    purchase_price INTEGER DEFAULT 0,
    physical_photo TEXT,
    sn_photo TEXT,
    notes TEXT,
    created_at DATETIME DEFAULT (datetime('now', '+7 hours')),
    FOREIGN KEY (branch_id) REFERENCES branches(id) ON DELETE RESTRICT,
    FOREIGN KEY (device_type_id) REFERENCES device_types(id) ON DELETE RESTRICT,
    FOREIGN KEY (brand_id) REFERENCES brands(id) ON DELETE SET NULL,
    FOREIGN KEY (model_id) REFERENCES device_models(id) ON DELETE SET NULL
  );

  -- 6. Network Devices Table (Operational Layer linked to Assets)
  CREATE TABLE IF NOT EXISTS devices (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    asset_id INTEGER UNIQUE,
    branch_id INTEGER NOT NULL,
    device_type_id INTEGER NOT NULL,
    brand_id INTEGER,
    model_id INTEGER,
    hostname TEXT NOT NULL,
    brand TEXT,
    model TEXT,
    switch_management TEXT,
    is_poe INTEGER DEFAULT 0,
    ip_address TEXT,
    mac_address TEXT,
    serial_number TEXT,
    room_location TEXT,
    port_layout TEXT DEFAULT '2_row',
    faceplate_template TEXT DEFAULT 'rackmount',
    physical_photo TEXT,
    sn_photo TEXT,
    created_at DATETIME DEFAULT (datetime('now', '+7 hours')),
    FOREIGN KEY (asset_id) REFERENCES assets(id) ON DELETE RESTRICT,
    FOREIGN KEY (branch_id) REFERENCES branches(id) ON DELETE CASCADE,
    FOREIGN KEY (device_type_id) REFERENCES device_types(id) ON DELETE RESTRICT,
    FOREIGN KEY (brand_id) REFERENCES brands(id) ON DELETE SET NULL,
    FOREIGN KEY (model_id) REFERENCES device_models(id) ON DELETE SET NULL
  );

  -- 7. Auto-Generated Device Ports Table
  CREATE TABLE IF NOT EXISTS device_ports (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    device_id INTEGER NOT NULL,
    port_number INTEGER NOT NULL,
    port_name TEXT NOT NULL,
    port_type TEXT NOT NULL,
    port_capacity TEXT DEFAULT '1G',
    FOREIGN KEY (device_id) REFERENCES devices(id) ON DELETE CASCADE
  );

  -- 8. Port-to-Port Connections Table
  CREATE TABLE IF NOT EXISTS connections (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    source_port_id INTEGER NOT NULL UNIQUE,
    target_port_id INTEGER UNIQUE,
    end_device_info TEXT,
    cable_type TEXT DEFAULT 'UTP Cat6',
    link_speed TEXT DEFAULT '1G',
    vlan_info TEXT,
    notes TEXT,
    created_at DATETIME DEFAULT (datetime('now', '+7 hours')),
    FOREIGN KEY (source_port_id) REFERENCES device_ports(id) ON DELETE CASCADE,
    FOREIGN KEY (target_port_id) REFERENCES device_ports(id) ON DELETE SET NULL
  );

  -- 9. Asset Movements / Mutation History Table
  CREATE TABLE IF NOT EXISTS asset_movements (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    asset_id INTEGER NOT NULL,
    movement_type TEXT NOT NULL,                -- 'DEPLOY' | 'DISMANTLE' | 'MUTASI_CABANG' | 'PINDAH_RUANG' | 'DISPOSAL'
    from_branch_id INTEGER,
    to_branch_id INTEGER,
    from_location TEXT,
    to_location TEXT,
    moved_by TEXT NOT NULL,
    movement_date DATETIME DEFAULT (datetime('now', '+7 hours')),
    notes TEXT,
    FOREIGN KEY (asset_id) REFERENCES assets(id) ON DELETE CASCADE,
    FOREIGN KEY (from_branch_id) REFERENCES branches(id) ON DELETE SET NULL,
    FOREIGN KEY (to_branch_id) REFERENCES branches(id) ON DELETE SET NULL
  );

  -- 10. Asset Maintenances / Repair History Table
  CREATE TABLE IF NOT EXISTS asset_maintenances (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    asset_id INTEGER NOT NULL,
    issue_date DATE NOT NULL,
    resolved_date DATE,
    problem_description TEXT NOT NULL,
    action_taken TEXT,
    service_vendor TEXT DEFAULT 'Internal IT',
    cost INTEGER DEFAULT 0,
    status TEXT NOT NULL DEFAULT 'open',        -- 'open' | 'resolved' | 'unrepairable'
    created_by TEXT,
    created_at DATETIME DEFAULT (datetime('now', '+7 hours')),
    FOREIGN KEY (asset_id) REFERENCES assets(id) ON DELETE CASCADE
  );

  -- 11. Users Table
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    full_name TEXT NOT NULL,
    username TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    profile_photo TEXT DEFAULT NULL,
    role TEXT NOT NULL DEFAULT 'branch_user',
    all_branches INTEGER NOT NULL DEFAULT 0,
    allowed_menus TEXT NOT NULL DEFAULT '["topology","assets","devices"]',
    is_active INTEGER NOT NULL DEFAULT 1,
    created_at DATETIME DEFAULT (datetime('now', '+7 hours'))
  );

  -- 12. User Branch Access
  CREATE TABLE IF NOT EXISTS user_branches (
    user_id INTEGER NOT NULL,
    branch_id INTEGER NOT NULL,
    PRIMARY KEY (user_id, branch_id),
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
    FOREIGN KEY (branch_id) REFERENCES branches(id) ON DELETE CASCADE
  );

  -- 13. Audit Logs Table
  CREATE TABLE IF NOT EXISTS audit_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER,
    username TEXT NOT NULL,
    user_fullname TEXT NOT NULL,
    branch_id INTEGER,
    action TEXT NOT NULL,
    entity_type TEXT NOT NULL,
    entity_id INTEGER,
    description TEXT NOT NULL,
    ip_address TEXT,
    created_at DATETIME DEFAULT (datetime('now', '+7 hours')),
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL,
    FOREIGN KEY (branch_id) REFERENCES branches(id) ON DELETE SET NULL
  );

  -- 14. Audit Aset Table
  CREATE TABLE IF NOT EXISTS asset_audits (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    audit_code TEXT UNIQUE NOT NULL,
    title TEXT NOT NULL,
    branch_id INTEGER NOT NULL,
    status TEXT NOT NULL DEFAULT 'in_progress', -- 'in_progress' | 'closed'
    notes TEXT,
    is_reconciled INTEGER NOT NULL DEFAULT 0,
    created_by INTEGER,
    started_at TEXT DEFAULT (datetime('now', 'localtime')),
    completed_at TEXT,
    FOREIGN KEY (branch_id) REFERENCES branches(id),
    FOREIGN KEY (created_by) REFERENCES users(id)
  );

  -- 15. Audit Aset User Table
  CREATE TABLE IF NOT EXISTS asset_audit_assignees (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    audit_id INTEGER NOT NULL,
    user_id INTEGER NOT NULL,
    assigned_at TEXT DEFAULT (datetime('now', 'localtime')),
    UNIQUE(audit_id, user_id),
    FOREIGN KEY (audit_id) REFERENCES asset_audits(id) ON DELETE CASCADE,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );

  -- 16. Audit Aset Item Table
  CREATE TABLE IF NOT EXISTS asset_audit_items (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    audit_id INTEGER NOT NULL,
    asset_id INTEGER,
    expected_branch_id INTEGER,
    found_branch_id INTEGER,
    expected_status TEXT,
    expected_condition TEXT,
    actual_condition TEXT,
    finding_type TEXT NOT NULL DEFAULT 'pending', -- 'pending' | 'matched' | 'condition_mismatch' | 'misplaced' | 'missing' | 'unregistered'
    unregistered_name TEXT,
    unregistered_type TEXT,
    unregistered_brand_model TEXT,
    unregistered_sn TEXT,
    unregistered_location TEXT,
    photo_evidence TEXT,
    notes TEXT,
    scanned_by INTEGER,
    scanned_at TEXT,
    FOREIGN KEY (audit_id) REFERENCES asset_audits(id) ON DELETE CASCADE,
    FOREIGN KEY (asset_id) REFERENCES assets(id) ON DELETE SET NULL,
    FOREIGN KEY (scanned_by) REFERENCES users(id) ON DELETE SET NULL
  );
`);

// Seed Default Settings (Zero-Hardcode Asset Code Format)
const insertSetting = db.prepare(`
  INSERT OR IGNORE INTO app_settings (setting_key, setting_value, description)
  VALUES (?, ?, ?)
`);
insertSetting.run(
  'asset_code_format',
  'INV/{BRANCH}/{YYMMDD}/{SEQ:6}',
  'Pola format kode aset otomatis. Variabel: {BRANCH}, {YYYY}, {YY}, {MM}, {DD}, {YYMMDD}, {SEQ:6}'
);
insertSetting.run(
  'organization_name',
  'IT Network Engineer',
  'Nama instansi/perusahaan yang dicetak pada label QR aset'
);

// Seed 1 default branch if empty
const countBranch = db.prepare('SELECT COUNT(*) as total FROM branches').get();
if (countBranch.total === 0) {
  db.prepare('INSERT INTO branches (branch_code, branch_name, address) VALUES (?, ?, ?)').run(
    'HO',
    'Head Office',
    '-'
  );
}

// Seed default device types with topology icons if empty
const countTypes = db.prepare('SELECT COUNT(*) as total FROM device_types').get();
if (countTypes.total === 0) {
  const insertType = db.prepare(`
    INSERT INTO device_types (type_name, is_switch, topology_accent_color, topology_icon_svg)
    VALUES (?, ?, ?, ?)
  `);
  const defaultTypes = [
    ['Router', 0],
    ['Switch', 1],
    ['Access Point', 0],
    ['Home Router', 0],
    ['Firewall', 0],
    ['Modem', 0],
    ['CCTV', 0],
    ['VOIP', 0],
    ['NVR', 0],
    ['DVR', 0],
    ['Server', 0]
  ];
  defaultTypes.forEach(([name, isSwitch]) => {
    const preset = DEFAULT_DEVICE_TYPE_ICONS[name] || { color: '#64748b', svg: null };
    insertType.run(name, isSwitch, preset.color, preset.svg);
  });
}

// Seed default brands if empty
const countBrands = db.prepare('SELECT COUNT(*) as total FROM brands').get();
if (countBrands.total === 0) {
  const insertBrand = db.prepare('INSERT INTO brands (brand_name) VALUES (?)');
  ['MikroTik', 'Ruijie', 'UniFi', 'Hikvision'].forEach(b => insertBrand.run(b));
}

// Seed default administrator user if empty (admin / admin123)
const countUsers = db.prepare('SELECT COUNT(*) as total FROM users').get();
if (countUsers.total === 0) {
  db.prepare(`
    INSERT INTO users (full_name, username, password_hash, role, all_branches, allowed_menus, is_active)
    VALUES (?, ?, ?, 'administrator', 1, ?, 1)
  `).run(
    'Administrator IT',
    'admin',
    hashPassword('admin123'),
    JSON.stringify([
      'topology',
      'assets',
      'devices',
      'branches',
      'device-types',
      'brands',
      'device-models',
      'users',
      'audit-logs'
    ])
  );
}

module.exports = db;