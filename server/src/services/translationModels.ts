import type { ModelFile } from "./models.js";

/**
 * Mozilla's translation models (the ones Firefox translates pages with, MPL-2.0). Every pair goes from or to English;
 * other pairs go through English. Addresses, sizes and checksums (unpacked) come from Mozilla's registry
 * `…/db/models.json`, status "Release", the smaller variant where there are several.
 */
export interface TranslationModel {
  model: ModelFile;
  /** Word list that speeds the model up. */
  shortlist: ModelFile;
  vocab: ModelFile;
}

const file = (path: string, bytes: number, sha256: string): ModelFile => ({
  url: `https://storage.googleapis.com/moz-fx-translations-data--303e-prod-translations-data/models/${path}`,
  sha256,
  bytes,
  license: "MPL-2.0",
  gzip: true,
});

export const TRANSLATION_MODELS: Record<string, TranslationModel> = {
  "de-en": {
    model: file("de-en/retrain_hr2_WZOW24i4QJmIib61LeHfwg/exported/model.deen.intgemm.alphas.bin.gz", 31561787, "3e6f7c2c2425d10824797270b382bee718ff34af2cab9308841c82ca46dc6f20"),
    shortlist: file("de-en/retrain_hr2_WZOW24i4QJmIib61LeHfwg/exported/lex.50.50.deen.s2t.bin.gz", 4945796, "113b98460468360cca68c042e1cddf49c4e1931cbb975ed04349c9a3bd607010"),
    vocab: file("de-en/retrain_hr2_WZOW24i4QJmIib61LeHfwg/exported/vocab.deen.spm.gz", 810073, "69f730becafa48e3bb2c244eab66456877c08959a02f2bd5519b5a3088b62f9c"),
  },
  "fr-en": {
    model: file("fr-en/retrain_hr_EFgIftH_RrCyzl5gjemVNg/exported/model.fren.intgemm.alphas.bin.gz", 31561787, "15f997bc0d13808b0b0fbd0786e684a3c8a52adcd8071844b76123fdacbf2b90"),
    shortlist: file("fr-en/retrain_hr_EFgIftH_RrCyzl5gjemVNg/exported/lex.50.50.fren.s2t.bin.gz", 4824120, "87c6752ea908f5f0347c10ac0cf7d80d9c2f4f20c81c90168f3e8230b56d4440"),
    vocab: file("fr-en/retrain_hr_EFgIftH_RrCyzl5gjemVNg/exported/vocab.fren.spm.gz", 814404, "783abf3abe075afdf8d85d233994bef2c3a064e935ab1bed946820aff6ac002a"),
  },
  "es-en": {
    model: file("es-en/retrain_hr_HbNjJ60BTwmVTbhfFxuduA/exported/model.esen.intgemm.alphas.bin.gz", 31561787, "4aed7734152ae0045d1a69ae49c86cfda18f53c61f90e95e1d1de1c7c7c3b033"),
    shortlist: file("es-en/retrain_hr_HbNjJ60BTwmVTbhfFxuduA/exported/lex.50.50.esen.s2t.bin.gz", 4636248, "e2610211d3b9577d012638fe7e7e74ed7b4b708ce96b9e792e67c282a6492daa"),
    vocab: file("es-en/retrain_hr_HbNjJ60BTwmVTbhfFxuduA/exported/vocab.esen.spm.gz", 816054, "5ae254fa9b15aa182e70fd2a6186b1333c63a29a48043a9224c6aa4fcac058ad"),
  },
  "it-en": {
    model: file("it-en/retrain_hr_d1nPDwVeSD6t-HdtWA4xNg/exported/model.iten.intgemm.alphas.bin.gz", 31561787, "21b70978ce2f3b4da7a06b5de86a09abe3acd30b9eee1b2ebb3582b9bad790bf"),
    shortlist: file("it-en/retrain_hr_d1nPDwVeSD6t-HdtWA4xNg/exported/lex.50.50.iten.s2t.bin.gz", 4713616, "0700d6d70b30490e68ff9deca0b45b80310745b491855bde3a13e1692d0cbce1"),
    vocab: file("it-en/retrain_hr_d1nPDwVeSD6t-HdtWA4xNg/exported/vocab.iten.spm.gz", 812724, "3ef0211d4ae6db21440892f180f2019fe2bfc110a330ffa9d2eca9665e4f2bc5"),
  },
  "nl-en": {
    model: file("nl-en/retrain_hr_JbTCb42HREGvK8d6aOCjFQ/exported/model.nlen.intgemm.alphas.bin.gz", 31561787, "ff987741ff15a5d94fff16cbef28f2b0a85a6e9547d982fad60ac09d16d11270"),
    shortlist: file("nl-en/retrain_hr_JbTCb42HREGvK8d6aOCjFQ/exported/lex.50.50.nlen.s2t.bin.gz", 4862412, "811ac8f9dcbd12706e2d73a7057a7bbe6b9f0607d15170ffe9439977e8229b41"),
    vocab: file("nl-en/retrain_hr_JbTCb42HREGvK8d6aOCjFQ/exported/vocab.nlen.spm.gz", 807708, "c09588ca5662b230ed65bd39a07f58d9f7dd21c3a19e4aeb1bff39bf3b297c56"),
  },
  "pl-en": {
    model: file("pl-en/retrain_hr_HLLa6ZwsSomB0kyBr7Iz6w/exported/model.plen.intgemm.alphas.bin.gz", 31561787, "06dbab3baa3bbceab746bc6a3bba807878f38536382c03acddf59d3edf3b5d94"),
    shortlist: file("pl-en/retrain_hr_HLLa6ZwsSomB0kyBr7Iz6w/exported/lex.50.50.plen.s2t.bin.gz", 4964208, "b295dfefa7022a62e105276e8c39fdfd67bffe588f4fd78583edd4e04ee0cb3b"),
    vocab: file("pl-en/retrain_hr_HLLa6ZwsSomB0kyBr7Iz6w/exported/vocab.plen.spm.gz", 821612, "2000f182efa8ce5f69bc3f9e574666b5bc2c0af684eedd32f69d15aa9021ea85"),
  },
  "pt-en": {
    model: file("pt-en/retrain_hr_drxrs5bGSsOWvfK9lyZISw/exported/model.pten.intgemm.alphas.bin.gz", 31561787, "7b854f1ec5a485dd33efd7c1bc01dd7d5a57f566957c5e47722af333f0ce9157"),
    shortlist: file("pt-en/retrain_hr_drxrs5bGSsOWvfK9lyZISw/exported/lex.50.50.pten.s2t.bin.gz", 4634492, "2685d8b6530be92a4db4cc61f15a097eb114552be15cb6c1699e9d2d99d24470"),
    vocab: file("pt-en/retrain_hr_drxrs5bGSsOWvfK9lyZISw/exported/vocab.pten.spm.gz", 816726, "d9f46182823d5bbc84201252b2dfcac28f63e561f0ec827ed858f241864c9def"),
  },
  "tr-en": {
    model: file("tr-en/statmt_xxxxxxxxRxSxxxxxxxxxxA/exported/model.tren.intgemm.alphas.bin.gz", 17140836, "bd18594ac5a7f1d9997e7ea5bd80272082219cf8b1ce604766e4f207eb86abbf"),
    shortlist: file("tr-en/statmt_xxxxxxxxRxSxxxxxxxxxxA/exported/lex.50.50.tren.s2t.bin.gz", 4662492, "d3374ab5267a73ee1aa1d926a298bd349426835f40856991ee959bc5cd4f9fce"),
    vocab: file("tr-en/statmt_xxxxxxxxRxSxxxxxxxxxxA/exported/vocab.tren.spm.gz", 811353, "ed328e589a3ccd70fd3ce7773fc3c01d8b7b18c687464cacf17fd40a8c0daadd"),
  },
  "ru-en": {
    model: file("ru-en/next26_RSpwfHrcSUC_rKTnhOEXzw/exported/model.ruen.intgemm.alphas.bin.gz", 31561787, "aa0efa194b3dbd2da129ba0b8db8ef139126cb0914e57072f62061294746f1e2"),
    shortlist: file("ru-en/next26_RSpwfHrcSUC_rKTnhOEXzw/exported/lex.50.50.ruen.s2t.bin.gz", 4397908, "c944e753f298bbdf6506388de7257fb48cbd12c83e2807e2c284fc323771895b"),
    vocab: file("ru-en/next26_RSpwfHrcSUC_rKTnhOEXzw/exported/vocab.ruen.spm.gz", 952371, "de8af5f87e231ee4016cec4bb482e6b584cb1ca34dcb624fc7b8398f25bb35df"),
  },
  "uk-en": {
    model: file("uk-en/spring-2024_WEPBsc-zQWSDn34b5KFscw/exported/model.uken.intgemm.alphas.bin.gz", 17141051, "2e7b8bc9d2569d8b4ae244e964cdc343a0aa3735cc83ecb664be84a37cb45f48"),
    shortlist: file("uk-en/spring-2024_WEPBsc-zQWSDn34b5KFscw/exported/lex.50.50.uken.s2t.bin.gz", 3914120, "32b5e0df493671a223cb5cb32430181cbb7fe6b5562c91dbc3d35410d37e5ff6"),
    vocab: file("uk-en/spring-2024_WEPBsc-zQWSDn34b5KFscw/exported/vocab.uken.spm.gz", 886410, "8b51480dfc4ca2d7a08d2bfdaa9e57353ca97e6cf3d5f9aba4c0179d3665bfc0"),
  },
  "cs-en": {
    model: file("cs-en/retrain_hr_EwWhUov8TP6D_oolATvbUA/exported/model.csen.intgemm.alphas.bin.gz", 31561787, "c815273b31074492eaab0ccd78d33d7ac16f94088707ab2492abaedcb9ee0b75"),
    shortlist: file("cs-en/retrain_hr_EwWhUov8TP6D_oolATvbUA/exported/lex.50.50.csen.s2t.bin.gz", 4990588, "eba6bd9575251525f1941640ea0b6527a06e72a46421579eafea04d635ee20a8"),
    vocab: file("cs-en/retrain_hr_EwWhUov8TP6D_oolATvbUA/exported/vocab.csen.spm.gz", 815154, "ee4b8ce15c8e1237c5f7a2d04741341beb0a5d5c09820f7ec08f13ee2b212755"),
  },
  "da-en": {
    model: file("da-en/spring-2024_U1vVpsWWT-K4L9pRfP1K1g/exported/model.daen.intgemm.alphas.bin.gz", 17141051, "2c1ace24220c905404bbb1de14bfeda8a391ef8d6c56f3b193a9d3e340d99b12"),
    shortlist: file("da-en/spring-2024_U1vVpsWWT-K4L9pRfP1K1g/exported/lex.50.50.daen.s2t.bin.gz", 4489412, "e5f50fba646e0d3cedf2957575aa84c3bdca6798ce32ccd63c956fc043d774a3"),
    vocab: file("da-en/spring-2024_U1vVpsWWT-K4L9pRfP1K1g/exported/vocab.daen.spm.gz", 796018, "b9392fcd9c53b802628d33a160f6eb52ca3d25a07ec9e015ab93b6bd5c7e8033"),
  },
  "sv-en": {
    model: file("sv-en/spring-2024_ObaRXwXeSW6HA_-J5_dE-g/exported/model.sven.intgemm.alphas.bin.gz", 17141051, "92d79e2725718b84aed486473bdfcbe6bba3e7094922d4bead8a121cfa346372"),
    shortlist: file("sv-en/spring-2024_ObaRXwXeSW6HA_-J5_dE-g/exported/lex.50.50.sven.s2t.bin.gz", 4645680, "1c4640765e806d905cdc4f51158f6f869c78709b9e8a43070877965fa13c160e"),
    vocab: file("sv-en/spring-2024_ObaRXwXeSW6HA_-J5_dE-g/exported/vocab.sven.spm.gz", 793049, "93427195fac4125722ed778707478ef78cb77b3fdf1ed5b93bee9fd36e30a8ec"),
  },
  "no-en": {
    model: file("no-en/h1-2025_YKogHXi6Q4es3P7fEWEaBw/exported/model.noen.intgemm.alphas.bin.gz", 17141051, "00ab7b969156f6c948be59dad4755e47a24eeb31aa39f02f1de7bce43081cc2a"),
    shortlist: file("no-en/h1-2025_YKogHXi6Q4es3P7fEWEaBw/exported/lex.50.50.noen.s2t.bin.gz", 4517876, "cc07976874c905e859918be71d3fe993c9ec8696d986db2418bb1a16ff4ea500"),
    vocab: file("no-en/h1-2025_YKogHXi6Q4es3P7fEWEaBw/exported/vocab.noen.spm.gz", 802367, "23eb1743070efac5a447f4f72aafda69b1985af272cece85a2f0bb08e6fcdeef"),
  },
  "fi-en": {
    model: file("fi-en/retrain_hr_C7-zSzS7Tm6zkOfVP7k0Gw/exported/model.fien.intgemm.alphas.bin.gz", 31561787, "e3887341f18bcc7787d9b59eb1229b56eefce18d49b7ebf1e62c55d65a377321"),
    shortlist: file("fi-en/retrain_hr_C7-zSzS7Tm6zkOfVP7k0Gw/exported/lex.50.50.fien.s2t.bin.gz", 5195132, "8bad431e07b062ba47f363b76e4656cc743fd608316d8a4830a4315e44ac9abb"),
    vocab: file("fi-en/retrain_hr_C7-zSzS7Tm6zkOfVP7k0Gw/exported/vocab.fien.spm.gz", 818770, "6a866911427f2916609ae89c7f2f04a78de3fdd8aa183039ecba986635d4f246"),
  },
  "el-en": {
    model: file("el-en/spring-2024_RJucgx7LRMKB9E4oSSzdtA/exported/model.elen.intgemm.alphas.bin.gz", 17141051, "0a43c3716156061494d995d0c88113e789f8d919e0c88a15bc1ad360e0482a8c"),
    shortlist: file("el-en/spring-2024_RJucgx7LRMKB9E4oSSzdtA/exported/lex.50.50.elen.s2t.bin.gz", 4295860, "2c969b069b3d230feddd17db2d74eb658a9b33b960d2d40adbca5496c9784e85"),
    vocab: file("el-en/spring-2024_RJucgx7LRMKB9E4oSSzdtA/exported/vocab.elen.spm.gz", 894960, "e1a1298cc2cf3968f3d7cc3b36bc463a4e1bf154272e8fb2f15142b54edc4349"),
  },
  "hu-en": {
    model: file("hu-en/next26_ehk9UNnTTNCsQ0eZhWcNXg/exported/model.huen.intgemm.alphas.bin.gz", 31561787, "477d9ff69eaaf692e9c87b5bad681748f56da2f81b0dd393665c90f5d6f7d55e"),
    shortlist: file("hu-en/next26_ehk9UNnTTNCsQ0eZhWcNXg/exported/lex.50.50.huen.s2t.bin.gz", 4847184, "9d701f7b9c7472ff0a02154983d67136ef50052b5955fbf32ced0eb8377d235c"),
    vocab: file("hu-en/next26_ehk9UNnTTNCsQ0eZhWcNXg/exported/vocab.huen.spm.gz", 832895, "77f61965a24b93eef9805d32049791b05fdc351ec4b3dfb938995f947390149c"),
  },
  "ro-en": {
    model: file("ro-en/spring-2024_RwH0W_MDRK2BmZA6VzAmBg/exported/model.roen.intgemm.alphas.bin.gz", 17141051, "e7542557fc6dbafacddae7b48e67fcdb07bd67b3fb55a76139edf366eca5dbdb"),
    shortlist: file("ro-en/spring-2024_RwH0W_MDRK2BmZA6VzAmBg/exported/lex.50.50.roen.s2t.bin.gz", 4691708, "d242745eadff6f345784fccf1d58046061501b28c8190ba5912a9da5f056cd2f"),
    vocab: file("ro-en/spring-2024_RwH0W_MDRK2BmZA6VzAmBg/exported/vocab.roen.spm.gz", 800832, "2a690fbcd1b79bc9b99c43d582252720e0900245c82ecc813c8eb05cf063fd0c"),
  },
  "hbs-en": {
    model: file("hbs-en/hbs_d85wHYN_SUmGIqekvLSNjA/exported/model.hbsen.intgemm.alphas.bin.gz", 31561787, "744c61ec0b987c44717f192fcebda7c2a1ac34f5cbfb56672771d28ff79c82c7"),
    shortlist: file("hbs-en/hbs_d85wHYN_SUmGIqekvLSNjA/exported/lex.50.50.hbsen.s2t.bin.gz", 5155408, "dccff06320cb87aaa6f93c246038b453d0d0c6f47fa3acd1162f104ac6a2c43f"),
    vocab: file("hbs-en/hbs_d85wHYN_SUmGIqekvLSNjA/exported/vocab.hbsen.spm.gz", 817335, "320561e2cef014a6d626a64822add3a387c91f609f23ea3b7f421d194075c14c"),
  },
  "ar-en": {
    model: file("ar-en/retrain_base-memory_X9fDxFreTOCslPKzb1CXTg/exported/model.aren.intgemm.alphas.bin.gz", 31561787, "7b7af0282dc5f4d8805b9a298c2fa828967e3f09ca10f1942ebeea0b2cfc12fa"),
    shortlist: file("ar-en/retrain_base-memory_X9fDxFreTOCslPKzb1CXTg/exported/lex.50.50.aren.s2t.bin.gz", 4627200, "4b45f14dbea40d368093a13563fc1ca48457ee70c1291c82b206f3baff210081"),
    vocab: file("ar-en/retrain_base-memory_X9fDxFreTOCslPKzb1CXTg/exported/vocab.aren.spm.gz", 860035, "51b4ee3f828d10015464523d0b4f5a6c086b0b2a9bde716a581001cf6c260366"),
  },
  "ja-en": {
    model: file("ja-en/cjk_retrain_base-memory_NLRJLD_pQFyrvgKtbie2nA/exported/model.jaen.intgemm.alphas.bin.gz", 43977787, "3a603e20bfe1be86071913f9e23ab5129075bc0a8490151020ac4821e4f17302"),
    shortlist: file("ja-en/cjk_retrain_base-memory_NLRJLD_pQFyrvgKtbie2nA/exported/lex.50.50.jaen.s2t.bin.gz", 9348172, "525f412f0d210536c2933c78ae395fa0bf2b5ee6cc5dda61ebc2e79410ebaee4"),
    vocab: file("ja-en/cjk_retrain_base-memory_NLRJLD_pQFyrvgKtbie2nA/exported/vocab.jaen.spm.gz", 1443222, "5cb217758bae05877bb3f0c2f612e4e7c1e4cb03c10db11f4a47098d7ae62919"),
  },
  "zh-en": {
    model: file("zh-en/cjk_retrain_base-memory_cNY_yaJCStGwnTeXgW8A5w/exported/model.zhen.intgemm.alphas.bin.gz", 43977787, "5cd149601802fc8a18124a1c1306144dbbedc058630c4ddb2d53aa76fa9c7c06"),
    shortlist: file("zh-en/cjk_retrain_base-memory_cNY_yaJCStGwnTeXgW8A5w/exported/lex.50.50.zhen.s2t.bin.gz", 9219192, "8524dd4c93ffd7f0ae7be32f77a7c14fea7cdbbebe34ea6ad0ec368d5ddd8b13"),
    vocab: file("zh-en/cjk_retrain_base-memory_cNY_yaJCStGwnTeXgW8A5w/exported/vocab.zhen.spm.gz", 1359697, "dff594318ab7d8b7b60b844ab98ebe6b932ae8045fab15235404c787715965b3"),
  },
  "ko-en": {
    model: file("ko-en/cjk_retrain_base-memory_QgYNtG3BTzKBFSV1wl06Pg/exported/model.koen.intgemm.alphas.bin.gz", 43977787, "7cb30cbc0a86e242084756445268a2346136771c92b884d9b4ebb077f67d5507"),
    shortlist: file("ko-en/cjk_retrain_base-memory_QgYNtG3BTzKBFSV1wl06Pg/exported/lex.50.50.koen.s2t.bin.gz", 8617516, "b26291f063ce216a74239275f0485534a38111203e59d42a2a56ba62d6eeb196"),
    vocab: file("ko-en/cjk_retrain_base-memory_QgYNtG3BTzKBFSV1wl06Pg/exported/vocab.koen.spm.gz", 1410063, "1c72b740ab793cdc3a8f16913dd6b4e806c77421077dd2d85edeb7be38418598"),
  },
  "en-de": {
    model: file("en-de/retrain_hr_fix_names_SCgGhxUPQ2WAECHLRtzrMg/exported/model.ende.intgemm.alphas.bin.gz", 31561787, "8df29d9494d19f47fd5d97c6a73474c6f657e9f81c1a607c431d02befdf3810f"),
    shortlist: file("en-de/retrain_hr_fix_names_SCgGhxUPQ2WAECHLRtzrMg/exported/lex.50.50.ende.s2t.bin.gz", 4347672, "7ed39f1cffbd68a27ddf05bbfe068de2060f1d7e69f1a20e27ae923551dd7393"),
    vocab: file("en-de/retrain_hr_fix_names_SCgGhxUPQ2WAECHLRtzrMg/exported/vocab.ende.spm.gz", 810073, "69f730becafa48e3bb2c244eab66456877c08959a02f2bd5519b5a3088b62f9c"),
  },
};
