Pod::Spec.new do |s|
  s.name           = 'secp256k1'
  s.version        = '0.7.1'
  s.summary        = 'The BIP-340 signatures of libsecp256k1, built from its official source.'
  s.author         = 'Bitcoin Core'
  s.homepage       = 'https://github.com/bitcoin-core/secp256k1'
  s.license        = { :type => 'MIT', :file => 'COPYING' }
  s.platforms      = { :ios => '16.4' }
  # The commit of the signed tag v0.7.1: a tag can move, a commit can't.
  s.source         = { :git => 'https://github.com/bitcoin-core/secp256k1.git', :commit => '1a53f4961f337b4d166c25fce72ef0dc88806618' }
  s.source_files   = 'include/secp256k1{,_extrakeys,_schnorrsig}.h', 'src/{secp256k1,precomputed_ecmult,precomputed_ecmult_gen}.c'
  s.preserve_paths = 'include/secp256k1_preallocated.h', 'src/**/*.h'
  # The default window of 15 adds a 1 MB table to the app and saves 2 us a check.
  s.pod_target_xcconfig = {
    'GCC_PREPROCESSOR_DEFINITIONS' => '$(inherited) ENABLE_MODULE_EXTRAKEYS=1 ENABLE_MODULE_SCHNORRSIG=1 ECMULT_WINDOW_SIZE=8'
  }
end
