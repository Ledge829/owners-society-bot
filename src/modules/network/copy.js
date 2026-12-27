'use strict';

// All network ticket wording lives here, so the voice can be changed without touching logic.
module.exports = {
  brand: 'Owners Society',
  panelTitle: 'Network Verification',
  panelBody: 'Own, co-own or manage a server? Verify your network and get recognised for what you have built.',
  openTitle: 'Verify Your Network',
  openIntro: (min) => `Send the invite links of the servers you **own, co-own or manage**. You need a combined total of at least **${min} members**.`,
  openHow: 'Send one link or several, across as many messages as you like. Use invites that never expire.',
  openNext: 'Once you are done, upload proof of your role or ownership. Staff review it and verify your servers.',
  rolesTitle: 'Network Roles',
  buttonsTitle: 'Buttons',
  buttons: [
    '**Done** on your **Servers Listed** message when every link is sent.',
    '**Remove Server** if you sent the wrong one.',
    '**Close** below to cancel and close this ticket.',
  ],
  listTitle: 'Servers Listed',
  listEmpty: 'Nothing listed yet. Send your first invite link.',
  proofTitle: 'Show Your Proof',
  proofBody: 'Upload screenshots showing your role or ownership in **each** new server, then press **Send to Staff**.',
};
