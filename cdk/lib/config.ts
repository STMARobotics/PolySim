export const production = {
    account: '738044534240', region: 'us-east-2', edgeRegion: 'us-east-1',
    backendStackName: 'polysim-backend',
    frontendStackName: 'polysim-frontend',
    certificateStackName: 'polysim-certificate',
    domainName: '7028robotics.com', hostname: 'polysim.7028robotics.com',
    hostedZoneId: 'Z014656337LGZWAE9JKJP',
    googleClientId: '574028865613-u39c674ft1f8fcmd7kv13ocm378enc61.apps.googleusercontent.com',
    googleSecretParameter: '/polysim/google-client-secret', allowedDomain: 'stmarobotics.org',
    // Optional relay for networks that block direct multiplayer connections, e.g. 'turn:192.168.1.10:3478'. See docs/MULTIPLAYER.md.
    relayUrl: '',
    adminEmails: [
        'zack.osowski@stmarobotics.org',
        'andy.gasser@stmarobotics.org',
    ],
};
