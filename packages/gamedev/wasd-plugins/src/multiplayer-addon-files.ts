/**
 * The files of every WASD Multiplayer add-on that WASD Engine shipped, which tell a project's unchanged copy of the
 * add-on from one that its game changed.
 * @module @deepseek-ai/dsh-wasd-plugins/src/multiplayer-addon-files
 */
import { createHash } from 'node:crypto'
import { extname } from 'node:path'

/** Extensions of the add-on's text files, whose digests read line endings as LF. */
const TEXT_EXTENSIONS: ReadonlySet<string> = new Set(['.gd', '.cfg', '.tscn', '.tres', '.gdshader', '.json', '.txt', '.md'])

/**
 * The digest that {@link SHIPPED_ADDON_FILES} records for a file of the add-on: the SHA-256 of its bytes, with CRLF line
 * endings read as LF in a text file, so a copy that a Windows checkout gave CRLF endings still counts as unchanged.
 * @param path - the file's path in the add-on folder, with forward slashes.
 * @param bytes - the file's content.
 * @returns the hexadecimal digest.
 */
export function addonFileDigest(path: string, bytes: Uint8Array): string {
  const text = TEXT_EXTENSIONS.has(extname(path).toLowerCase())
  const content = text ? Buffer.from(Buffer.from(bytes).toString('utf8').replaceAll('\r\n', '\n'), 'utf8') : bytes
  return createHash('sha256').update(content).digest('hex')
}

/**
 * Every set of files that WASD Engine shipped as the WASD Multiplayer add-on, by the version its `plugin.cfg` names:
 * each file's path in the add-on folder with its {@link addonFileDigest}. Markdown files are left out, since they
 * document the add-on and may change within a version; {@link SHIPPED_ADDON_DOCS} records them. 1.2.0 shipped two
 * sets: WASD Engine 0.2.4 changed its files without a new version. A release of a WASD Engine records the add-on it
 * ships under that add-on's version for good, and a later change of the add-on's files takes a new version;
 * `tests/multiplayer-addon-files.spec.ts` checks that the add-on in `addon/wasd_multiplayer/` is recorded under its
 * version.
 */
export const SHIPPED_ADDON_FILES: Readonly<Record<string, readonly Readonly<Record<string, string>>[]>> = {
  '1.0.0': [
    {
      'examples/lobby_menu.gd': '731b86ff8ca90428b6b71437ee4268cd5ef3bb88fa41bf873f8339c39f83d2e5',
      'examples/lobby_menu.tscn': '6756e02ebda7dec377d9768a871ba350f55a8840848126413a4423566e75d65a',
      'internal/api.gd': '8483210e9892e4f7530ce3924f674da84653571395ddd8ee843fc08413372211',
      'internal/config.gd': '9d7f2279d78646825f6f7b40d4562f38d5a89d91905b3fa1c7834f8202648d24',
      'internal/counting_peer.gd': '7e0361de6b987c4af0aa25e1a5d90b1fccbb9b35fc4dc4b2dc814aaef864a136',
      'internal/server_files.gd': 'd0f186f421b838b3e5f82e318e93a15d3f1c1e78a1ef92b8e14078a313bb20be',
      'internal/signal_client.gd': 'cb55fb9468437e668e7d610f148f8e917de7aca8cd84e1bdbeedd179f26b1779',
      'internal/tokens.gd': '44f7cd8a2725ad85e8ff48d3357913d2a98caab6e66cdb246edf415c5d8f9826',
      'internal/web_bridge.gd': '2735482d9f4080bea200b460e49e5f2a28cde2a7c600acd8379c38450d785692',
      'plugin.cfg': 'cd11608de87ec88084b5dd32879b353763bfbc339871333ce2741130fe9de743',
      'plugin.gd': '51251ff3e0555ad127ebb75bd4aac328ef08ea824e445a59a273a5dcc9664b1e',
      'wasd_multiplayer.gd': '4cce3d3daf0b120a35dc88858f5f3538236ad5b97760989517dce4b1fb09c3b8',
    },
  ],
  '1.1.0': [
    {
      'examples/lobby_menu.gd': '731b86ff8ca90428b6b71437ee4268cd5ef3bb88fa41bf873f8339c39f83d2e5',
      'examples/lobby_menu.tscn': '6756e02ebda7dec377d9768a871ba350f55a8840848126413a4423566e75d65a',
      'internal/api.gd': '8483210e9892e4f7530ce3924f674da84653571395ddd8ee843fc08413372211',
      'internal/config.gd': '9d7f2279d78646825f6f7b40d4562f38d5a89d91905b3fa1c7834f8202648d24',
      'internal/counting_peer.gd': '7e0361de6b987c4af0aa25e1a5d90b1fccbb9b35fc4dc4b2dc814aaef864a136',
      'internal/server_files.gd': 'd0f186f421b838b3e5f82e318e93a15d3f1c1e78a1ef92b8e14078a313bb20be',
      'internal/signal_client.gd': '645bba006c8a2e27869710c23452e2c6db148cfb713fdfee1c849fbea919936f',
      'internal/tokens.gd': '44f7cd8a2725ad85e8ff48d3357913d2a98caab6e66cdb246edf415c5d8f9826',
      'internal/web_bridge.gd': 'c05b8a7e27a9327b75e6b9fa669277a6e00918bbde06b72b5c37d46ad2434bb7',
      'plugin.cfg': '5de1a6d676a1e57ca5b2c4803b70286600b06b7f7b4187e56eb1934decdf3dc1',
      'plugin.gd': '51251ff3e0555ad127ebb75bd4aac328ef08ea824e445a59a273a5dcc9664b1e',
      'wasd_multiplayer.gd': '2e0be2e6c8ec0c6fbd08e090a5ae171d991d05a4c8c55e1682cbd7a1f2daf560',
    },
  ],
  '1.2.0': [
    {
      'examples/lobby_menu.gd': '731b86ff8ca90428b6b71437ee4268cd5ef3bb88fa41bf873f8339c39f83d2e5',
      'examples/lobby_menu.tscn': '6756e02ebda7dec377d9768a871ba350f55a8840848126413a4423566e75d65a',
      'internal/api.gd': '8483210e9892e4f7530ce3924f674da84653571395ddd8ee843fc08413372211',
      'internal/config.gd': '9d7f2279d78646825f6f7b40d4562f38d5a89d91905b3fa1c7834f8202648d24',
      'internal/counting_peer.gd': '7e0361de6b987c4af0aa25e1a5d90b1fccbb9b35fc4dc4b2dc814aaef864a136',
      'internal/server_files.gd': 'd0f186f421b838b3e5f82e318e93a15d3f1c1e78a1ef92b8e14078a313bb20be',
      'internal/signal_client.gd': '645bba006c8a2e27869710c23452e2c6db148cfb713fdfee1c849fbea919936f',
      'internal/tokens.gd': '44f7cd8a2725ad85e8ff48d3357913d2a98caab6e66cdb246edf415c5d8f9826',
      'internal/web_bridge.gd': 'c05b8a7e27a9327b75e6b9fa669277a6e00918bbde06b72b5c37d46ad2434bb7',
      'plugin.cfg': 'ab548a5c092997db0efc0521ceab533880cb99a9db85742b1d013dd0d8d32c2b',
      'plugin.gd': '51251ff3e0555ad127ebb75bd4aac328ef08ea824e445a59a273a5dcc9664b1e',
      'wasd_multiplayer.gd': '3f89dba2808c333eb17fa3cfcf1c9628e8ca5817f41fc20b0f0036d4b5c16c14',
    },
    {
      'examples/lobby_menu.gd': '731b86ff8ca90428b6b71437ee4268cd5ef3bb88fa41bf873f8339c39f83d2e5',
      'examples/lobby_menu.tscn': '6756e02ebda7dec377d9768a871ba350f55a8840848126413a4423566e75d65a',
      'internal/api.gd': '0f952f690d985a75ba163873c6cd4c38917bf474d374aacf51a510c64033df4d',
      'internal/config.gd': '9fb6ab8753e7c2921f9af3736f44c07b1c4b0120bdf9111594a493043d21476a',
      'internal/counting_peer.gd': '7e0361de6b987c4af0aa25e1a5d90b1fccbb9b35fc4dc4b2dc814aaef864a136',
      'internal/server_files.gd': 'd0f186f421b838b3e5f82e318e93a15d3f1c1e78a1ef92b8e14078a313bb20be',
      'internal/signal_client.gd': '645bba006c8a2e27869710c23452e2c6db148cfb713fdfee1c849fbea919936f',
      'internal/tokens.gd': '44f7cd8a2725ad85e8ff48d3357913d2a98caab6e66cdb246edf415c5d8f9826',
      'internal/web_bridge.gd': 'c05b8a7e27a9327b75e6b9fa669277a6e00918bbde06b72b5c37d46ad2434bb7',
      'plugin.cfg': 'ab548a5c092997db0efc0521ceab533880cb99a9db85742b1d013dd0d8d32c2b',
      'plugin.gd': '51251ff3e0555ad127ebb75bd4aac328ef08ea824e445a59a273a5dcc9664b1e',
      'wasd_multiplayer.gd': 'ab9d06375764afb6f905b7ed456fb2868c013896437e335d8b68067234a8bd87',
    },
  ],
  '1.3.0': [
    {
      'examples/lobby_menu.gd': '731b86ff8ca90428b6b71437ee4268cd5ef3bb88fa41bf873f8339c39f83d2e5',
      'examples/lobby_menu.tscn': '6756e02ebda7dec377d9768a871ba350f55a8840848126413a4423566e75d65a',
      'internal/api.gd': '7ac2dffbd18fdb714a60e83801c458172dd8c279b3305840355f2ea4f250b443',
      'internal/config.gd': 'e59cb9a7dce25751887f4d4f9b8bfecd8176b140ac89db68177bf8a072a54b3f',
      'internal/counting_peer.gd': '7e0361de6b987c4af0aa25e1a5d90b1fccbb9b35fc4dc4b2dc814aaef864a136',
      'internal/server_files.gd': 'd0f186f421b838b3e5f82e318e93a15d3f1c1e78a1ef92b8e14078a313bb20be',
      'internal/signal_client.gd': '645bba006c8a2e27869710c23452e2c6db148cfb713fdfee1c849fbea919936f',
      'internal/tokens.gd': '44f7cd8a2725ad85e8ff48d3357913d2a98caab6e66cdb246edf415c5d8f9826',
      'internal/web_bridge.gd': 'fe466bd7bdcefefe49880f266b7a97946049db03bace164cbf662606d709ee84',
      'plugin.cfg': '705fec5fc81c334eaf9050464ef4af9a4df93a4f1a53619a3feaf64d8c0cb880',
      'plugin.gd': '51251ff3e0555ad127ebb75bd4aac328ef08ea824e445a59a273a5dcc9664b1e',
      'wasd_multiplayer.gd': '43d16dba0685012d18167d3ac56a53ef6f157ae3d0da8a4810a10ab4555745ee',
    },
  ],
  '1.4.0': [
    {
      'examples/lobby_menu.gd': '731b86ff8ca90428b6b71437ee4268cd5ef3bb88fa41bf873f8339c39f83d2e5',
      'examples/lobby_menu.tscn': '6756e02ebda7dec377d9768a871ba350f55a8840848126413a4423566e75d65a',
      'internal/api.gd': '7ac2dffbd18fdb714a60e83801c458172dd8c279b3305840355f2ea4f250b443',
      'internal/config.gd': '689946fb83df1fbaa6f7f79c18203951eb27d9706ff0c0ba8fd0b03126c167ae',
      'internal/counting_peer.gd': '7e0361de6b987c4af0aa25e1a5d90b1fccbb9b35fc4dc4b2dc814aaef864a136',
      'internal/server_files.gd': 'd0f186f421b838b3e5f82e318e93a15d3f1c1e78a1ef92b8e14078a313bb20be',
      'internal/signal_client.gd': '645bba006c8a2e27869710c23452e2c6db148cfb713fdfee1c849fbea919936f',
      'internal/tokens.gd': '44f7cd8a2725ad85e8ff48d3357913d2a98caab6e66cdb246edf415c5d8f9826',
      'internal/voice.gd': '308cb83449f67c2621ca97e6b6eed9fe9e55e129eaba871942ff517bceaa440b',
      'internal/voice_native.gd': '40141df631a675e3f32fe0cac42a5b535e5402c382de290f43db8c3113aed4b6',
      'internal/voice_test.gd': '7bdeb23bd80dc909168d7eacfa4497374787c6caf1091a9f5a869ed68f3b5dc2',
      'internal/voice_web.gd': 'e8dcebef82d12ef16854f0a8afb2597c9074a9a24a683f6c2c578d28011d5597',
      'internal/web_bridge.gd': 'fe466bd7bdcefefe49880f266b7a97946049db03bace164cbf662606d709ee84',
      'plugin.cfg': '1bbc09de22d69b6794a16c19baaf176f134f735748a7cd0ee42e15003d4acfb0',
      'plugin.gd': '51251ff3e0555ad127ebb75bd4aac328ef08ea824e445a59a273a5dcc9664b1e',
      'wasd_multiplayer.gd': 'a8b3771e96f85f1e517e0f59be303586ccb2030a45b4ab7ab8434f2b88654074',
    },
  ],
  '1.5.0': [
    {
      'examples/lobby_menu.gd': '731b86ff8ca90428b6b71437ee4268cd5ef3bb88fa41bf873f8339c39f83d2e5',
      'examples/lobby_menu.tscn': '6756e02ebda7dec377d9768a871ba350f55a8840848126413a4423566e75d65a',
      'internal/api.gd': '7ac2dffbd18fdb714a60e83801c458172dd8c279b3305840355f2ea4f250b443',
      'internal/config.gd': 'de5d6bfd0673f6bb909ac1df383ac86d18a32601a260354a9597f524587d049d',
      'internal/counting_peer.gd': '7e0361de6b987c4af0aa25e1a5d90b1fccbb9b35fc4dc4b2dc814aaef864a136',
      'internal/server_files.gd': 'd0f186f421b838b3e5f82e318e93a15d3f1c1e78a1ef92b8e14078a313bb20be',
      'internal/signal_client.gd': '645bba006c8a2e27869710c23452e2c6db148cfb713fdfee1c849fbea919936f',
      'internal/tokens.gd': 'fdb82161fa6f2ec8300af19b2c271bab3b02dbf3ce44be5e067954396630f6a0',
      'internal/voice.gd': '04085049e3bfa8cbca7d173e4636cbb5eaf4375d98129efda06f3cbcbe355090',
      'internal/voice_native.gd': '3fe3b5f7add1a973008e2e546d25c9b748a02e33090dc0925484e1fd4401fd12',
      'internal/voice_test.gd': 'dbbae29c3af5614f46ee20a3db610d6b91dd80448539c6fa2c78052525ff07df',
      'internal/voice_web.gd': 'cc2f5e1671785dda349686d821ea110449cbc2b51db690f6027141e07adfc848',
      'internal/web_bridge.gd': 'fe466bd7bdcefefe49880f266b7a97946049db03bace164cbf662606d709ee84',
      'plugin.cfg': '292734d27ddbb10e9e1c764a7c4098ab02ddc6feef517a6267db4a18000bcdca',
      'plugin.gd': '51251ff3e0555ad127ebb75bd4aac328ef08ea824e445a59a273a5dcc9664b1e',
      'wasd_multiplayer.gd': 'b18b2f58714f8b73eda3176d16e5f5e1607ffdffa92702bfc725c8eabf00abc3',
    },
  ],
}

/**
 * Every Markdown file that WASD Engine shipped in the add-on folder, whatever the add-on's version: each one's path with
 * the {@link addonFileDigest} of each text it had. A change of these files needs no new version, only its digest here;
 * `tests/multiplayer-addon-files.spec.ts` checks that the Markdown files in `addon/wasd_multiplayer/` are recorded.
 */
export const SHIPPED_ADDON_DOCS: Readonly<Record<string, readonly string[]>> = {
  'README.md': [
    'c1f7e1e1413975e26a8b2be1884107fedbae1d22e14cb5d6cb2a066ac0f7d667',
    'f7b17e8c01550648c95d3408a8f65bfc39cfa95b0d5f1109e9af25c5e9f431f6',
    '03a57fc43fcb0907261c4e814eb057c9272d265a67dd3fa135bb33d086e96233',
    'aadfd806ea28a5987bf7409b92cfa8f1868f1214ae510904aca2fd50a4ec6c0a',
    'c1f37784e2ce49e4ba719e5d33369cb069a068b65f27b77eda91f1534b0cac4b',
    '4f3d818e4f2502bd949fc0772be997624b3d8fc823d762890fa988cb77dffb1d',
    '2c2b9bc51928bb04c68de3bd9be15c948fd518f3071e7a477e08fd71c0778d64',
    '1d45cb16235a85253f17db11239e395b5767f99f42a10631e8207553cc719de9',
    'de28e89c50ab2f5e142632168e8b24de7b799667a3e6a07bd951466c69d3f8ae',
    'de4e198f4ce3d9a2b1a5cbf54038ace89fba9247759f6bacebc9eb2a080de474',
    '693068c49f41bf0662b3af8bee491c05adb7c2739d90c5fdf6ab610d03e57918',
    '49967a9ae73dfc7e45ff5ba00d38c1bffff9aa251a70afd32400ac91cb62cdfc',
    '89166d571459010f0d930f7430c7d4cab3923b11ee694c4c573b13413d79b230',
  ],
  'README.zh.md': [
    '69a4b42c89bcd3fb3b7e106a8b36f0959e625275be29affbb81488604c8a1f2b',
    'd5c395dab734c29eb081907fba71891ad11ef9937c5986147c3992989602371a',
    'ae9628306e216fd724f70d3356a76802fe88264a1f205e8edcbc55ee88e7af8e',
    'a852c5175c14bb34b09a238a134489223ed1e40f423b0914d04e89eaa70bc5b1',
    'd11ae7b9b01f957b99d8d6c2bac8dc08d52c43fcd60cb10ed83137d5b2393ee4',
    '36cb3bcf412cf309e4bf73f75e733647b9ceaa48051043fc5e49faf2b39c7637',
    'fad40a9407ad3216a443eb28e5c68c4bf108f6f9ca1a9534aa419ec925ca280e',
    '3ffad0da1fbf1e7f159d3697ccbf302cc55e44cd257696bad22c54df261808f1',
    '9dd4b7bf76a602e37e94a87538554eaee2f1e8db0f6e8daa6dea6e61117f1609',
    '574192151899c7b26f6e21b93e928452c7e18a4d8b6fd0679a0b047cb55f78e2',
    '287674ebf290f789bd749cfd735e91bdd7e36882a121107c8bc35195ab384879',
    '9d94369db44ff4a795ed6a9f5b22cc5f24688b82066f6c3943708fcdcce4dbbc',
    '3d5831a2d4666f3611b54df5a1d11c5bf1f009b959875db6cba9cfeec8c86e55',
  ],
}

/** The digests each path of the add-on folder had in any shipped add-on, its Markdown files included. */
const SHIPPED_DIGESTS: ReadonlyMap<string, ReadonlySet<string>> = (() => {
  const digests = new Map<string, Set<string>>()
  const add = (path: string, digest: string): void => {
    const known = digests.get(path) ?? new Set<string>()
    known.add(digest)
    digests.set(path, known)
  }
  for (const files of Object.values(SHIPPED_ADDON_FILES).flat()) {
    for (const [path, digest] of Object.entries(files)) add(path, digest)
  }
  for (const [path, texts] of Object.entries(SHIPPED_ADDON_DOCS)) {
    for (const digest of texts) add(path, digest)
  }
  return digests
})()

/**
 * Whether a file of a project's add-on folder is one that WASD Engine shipped at that path, in any version, as
 * {@link SHIPPED_ADDON_FILES} and {@link SHIPPED_ADDON_DOCS} record them.
 * @param path - the file's path in the add-on folder, with forward slashes.
 * @param digest - its {@link addonFileDigest}.
 * @returns true for a shipped file, false for a file the game changed or added.
 */
export function isShippedAddonFile(path: string, digest: string): boolean {
  return SHIPPED_DIGESTS.get(path)?.has(digest) === true
}

/**
 * Whether an add-on version shipped a file at a path.
 * @param version - the version, as a `plugin.cfg` names it.
 * @param path - the path in the add-on folder, with forward slashes.
 * @returns true when a set of files recorded under `version` has a file there.
 */
export function shippedAddonHas(version: string, path: string): boolean {
  return (SHIPPED_ADDON_FILES[version] ?? []).some(files => Object.hasOwn(files, path))
}
