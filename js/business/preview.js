'use strict';

// Einstieg für die Vorschau (Artefakt): nur der Business-Teil mit Demo-Controller,
// ohne das Kalibrier-Tool (das braucht einen echten Controller per USB am PC).

import { initBusiness } from './index.js';
import { toast } from './ui.js';

window.BZ_PREVIEW = true;
window.connect = () => toast('In der Vorschau nicht möglich – nimm den Demo-Controller.', 'info');

initBusiness();
